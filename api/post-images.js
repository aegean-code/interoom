import { createClient } from '@supabase/supabase-js';
import { imageInputLimit, sanitizePostImage } from '../server/post-image.js';

const bucket = 'post-images';
const storagePath = id => `${id}.jpg`;
const noCache = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (body, status = 200) => Response.json(body, { status, headers: noCache });
const failed = (message, status) => json({ message }, status);
const authOptions = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

function clients(request) {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const secret = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !secret) return null;
  const authorization = request.headers.get('authorization') || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  return {
    service: createClient(url, secret, { auth: authOptions }),
    viewer: createClient(url, key, { auth: authOptions, global: { headers: { Authorization: authorization } } }),
    token,
  };
}

function unavailable(operation, error) {
  // Avoid logging JWTs, image bytes, and Storage request URLs.
  console.error('Post images:', operation, error?.code || error?.statusCode || '');
  return failed('Post images are temporarily unavailable. Try again.', 503);
}

async function uploadImage(request) {
  const connection = clients(request);
  if (!connection) return failed('Image uploads are temporarily unavailable.', 503);
  const { viewer, service, token } = connection;
  if (!token) return failed('Sign in to upload images.', 401);
  const [{ data: auth, error: authError }, eligibility] = await Promise.all([
    service.auth.getUser(token), viewer.rpc('post_image_eligible'),
  ]);
  if (authError || !auth?.user) return failed('Sign in to upload images.', 401);
  if (eligibility.error) return unavailable('check upload eligibility', eligibility.error);
  if (!eligibility.data) return failed('Complete your profile before uploading images.', 403);
  if (Number(request.headers.get('content-length')) > imageInputLimit) return failed('Choose a smaller image.', 413);

  // Reserve before allocating decoder resources. Failed attempts age out safely.
  const reservation = await service.rpc('post_image_reserve', { uploader: auth.user.id });
  if (reservation.error?.code === 'P0001') return failed('Image upload limit reached. Try again later.', 429);
  if (reservation.error || !reservation.data) return unavailable('reserve upload', reservation.error);
  const id = reservation.data;
  let bytes;
  try {
    bytes = await sanitizePostImage(Buffer.from(await request.arrayBuffer()));
  } catch {
    return failed('Choose a readable JPEG, PNG or WebP image under 3 MB.', 422);
  }
  const upload = await service.storage.from(bucket).upload(storagePath(id), bytes, {
    contentType: 'image/jpeg', cacheControl: '0',
  });
  if (upload.error) return unavailable('store upload', upload.error);
  const ready = await service.from('post_images').update({ ready_at: new Date().toISOString() }).eq('id', id);
  if (ready.error) return unavailable('confirm upload', ready.error);
  return json({ id }, 201);
}

const imageUuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

async function readImage(request) {
  const connection = clients(request);
  if (!connection) return failed('Post images are temporarily unavailable.', 503);
  const { viewer, service, token } = connection;
  if (!token) return failed('Sign in to view images.', 401);
  const params = new URL(request.url).searchParams;
  const id = (params.get('id') ?? '').toLowerCase();
  const report = params.get('report');
  if (!imageUuid.test(id) || (report !== null && !imageUuid.test(report))) return failed('Image unavailable.', 404);
  const visible = report === null
    ? await viewer.from('post_images').select('id').eq('id', id).maybeSingle()
    : await viewer.rpc('reply_report_images', { report_id: report });
  if (visible.error && visible.error.code !== '42501') return unavailable('check attachment access', visible.error);
  const allowed = report === null ? visible.data?.id === id : visible.data?.some?.(item => item.id === id);
  if (!allowed) return failed('Image unavailable.', 404);
  const image = await service.storage.from(bucket).download(storagePath(id));
  if (image.error) return unavailable('read attachment', image.error);
  return new Response(image.data, { headers: { ...noCache, 'Content-Type': 'image/jpeg' } });
}


export async function runImageCleanup(request) {
  const secret = process.env.CRON_SECRET;
  if (request.method !== 'GET') return new Response(null, { status: 405, headers: { ...noCache, Allow: 'GET' } });
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) return failed('Unauthorized.', 401);
  const connection = clients(request);
  if (!connection) return failed('Post images are temporarily unavailable.', 503);
  const { service } = connection;
  let count = 0;
  for (let batch = 0; batch < 5; batch++) {
    const { data: ids, error } = await service.rpc('post_image_sweep');
    if (error) return unavailable('claim cleanup batch', error);
    if (!ids.length) break;
    const removed = await service.storage.from(bucket).remove(ids.map(storagePath));
    if (removed.error) return unavailable('remove expired objects', removed.error);
    const cleared = await service.from('post_images').delete().in('id', ids);
    if (cleared.error) return unavailable('clear expired metadata', cleared.error);
    count += ids.length;
    if (ids.length < 100) break;
  }
  return json({ removed: count });
}


export default {
  async fetch(request) {
    if (request.method === 'POST') return uploadImage(request);
    if (request.method === 'GET') return readImage(request);
    return new Response(null, { status: 405, headers: { ...noCache, Allow: 'GET, POST' } });
  },
};
