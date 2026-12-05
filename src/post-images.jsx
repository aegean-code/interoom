import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { supabase } from './community';
import { decodePhoto, encodePhoto } from './photo-image';

export const postImageLimit = 4;
const endpoint = '/api/post-images';

export async function uploadPostImage(image) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw { photoMessage: 'Sign in again before uploading images.' };
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': image.type },
    body: image,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.id) throw { photoMessage: result.message || 'An image couldn’t be uploaded. Try again.' };
  return result.id;
}

async function preparePostImage(file) {
  const bitmap = await decodePhoto(file);
  try {
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await encodePhoto(canvas);
  } finally { bitmap.close(); }
}

function ImagePreview({ image, index, disabled, remove }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const preview = URL.createObjectURL(image);
    setUrl(preview);
    return () => URL.revokeObjectURL(preview);
  }, [image]);
  return <div className="post-image-preview">
    {url && <img src={url} alt={`Attachment ${index + 1} preview`} />}
    <button type="button" className="icon-button" disabled={disabled} onClick={remove} aria-label={`Remove attachment ${index + 1}`}><X size={17} /></button>
  </div>;
}

export function PostImagePicker({ images, onChange, pending, preparing, setPreparing }) {
  const [error, setError] = useState('');
  async function pick(event) {
    const files = Array.from(event.target.files);
    event.target.value = '';
    if (!files.length) return;
    if (files.length + images.length > postImageLimit) {
      setError('Choose up to four images for each post.');
      return;
    }
    setPreparing(true);
    setError('');
    const next = [...images];
    const failures = [];
    try {
      for (const file of files) {
        try {
          const image = await preparePostImage(file);
          next.push(image);
        } catch (error) {
          failures.push(error.photoMessage || 'An image couldn’t be prepared.');
        }
      }
      onChange(next);
      setError([...new Set(failures)].join(' '));
    } finally { setPreparing(false); }
  }
  return <div className="post-image-picker">
    <label><ImagePlus size={17} aria-hidden="true" /> Add images
      <input type="file" accept="image/jpeg,image/png,image/webp" multiple
        aria-describedby="post-image-limits" onChange={pick} disabled={pending || preparing || images.length >= postImageLimit} />
    </label>
    <small id="post-image-limits">{images.length} of 4 images · JPEG, PNG or WebP · up to 8 MB each</small>
    {preparing && <small role="status">Preparing images…</small>}
    {error && <p className="error" role="alert">{error}</p>}
    {images.length > 0 && <div className="post-image-grid">
      {images.map((image, index) => <ImagePreview key={index} image={image} index={index} disabled={pending || preparing}
        remove={() => { onChange(images.filter(item => item !== image)); setError(''); }} />)}
    </div>}
  </div>;
}

function PostImage({ id, index }) {
  const tile = useRef(null);
  const dialog = useRef(null);
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState(null);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState(false);

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: '200px' });
    observer.observe(tile.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    let objectUrl;
    async function load() {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) throw new Error('Session unavailable');
        const response = await fetch(`${endpoint}?id=${encodeURIComponent(id)}`, {
          signal: controller.signal, headers: { Authorization: `Bearer ${session.access_token}` }, cache: 'no-store',
        });
        if (!response.ok) throw new Error('Image unavailable');
        const image = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(image);
        setUrl(objectUrl);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    load();
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [id, visible, retry]);

  return <div ref={tile} className="post-image-tile">
    {url ? <button className="post-image-button" onClick={() => dialog.current.showModal()} aria-label={`Open attachment ${index + 1}`}>
      <img src={url} alt={`Post attachment ${index + 1}`} />
    </button> : error ? <button className="text-button" onClick={() => { setError(false); setRetry(value => value + 1); }}>Retry image</button> : null}
    {url && <dialog ref={dialog} className="post-image-dialog" aria-label={`Post attachment ${index + 1}`}>
      <button className="icon-button" aria-label="Close image" onClick={() => dialog.current.close()}><X size={20} /></button>
      <img src={url} alt={`Post attachment ${index + 1}`} />
    </dialog>}
  </div>;
}

export function PostImages({ images }) {
  if (!images?.length) return null;
  return <div className="post-image-grid">
    {[...images].sort((a, b) => a.position - b.position).map((image, index) => <PostImage key={image.id} id={image.id} index={index} />)}
  </div>;
}
