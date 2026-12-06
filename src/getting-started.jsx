import React, { useCallback } from 'react';
import { ArrowRight, BookOpen, Camera, Check, Hash, School, TrendingUp, UserPlus, Users } from 'lucide-react';
import { useResource } from './async-ui';
import { usePhotoPath } from './avatar';
import { campusApi } from './campus-api';
import { supabase } from './community';
import './getting-started.css';

export function GettingStarted({ userId, profile, institutionId, memberships, editProfile, openCampus, openRecommendations, openRooms, openInvites, openStudyGroups, openPopular, onSkip }) {
  const loadDetails = useCallback(async () => {
    const { data, error } = await supabase.from('member_details').select('interests,languages').eq('user_id', userId).maybeSingle();
    if (error) throw error;
    return data;
  }, [userId]);
  const loadCampus = useCallback(() => institutionId ? campusApi.directory(institutionId) : Promise.resolve([]), [institutionId]);
  const details = useResource(loadDetails).items;
  const community = useResource(loadCampus).items?.[0];
  const { path } = usePhotoPath(userId, profile.avatar_path);
  const hasPhoto = Boolean(path);
  const hasDetails = Boolean(details?.interests || details?.languages);
  const hasRoom = memberships.items?.some(id => !id.startsWith('campus-'));
  const tasks = [
    { label: hasPhoto ? 'Edit profile photo' : 'Add a profile photo', Icon: Camera, done: hasPhoto, action: editProfile },
    { label: hasDetails ? 'Edit interests and languages' : 'Choose interests and languages', Icon: BookOpen, done: hasDetails, action: editProfile },
    { label: community ? 'Open my school community' : 'Find my school community', Icon: School, done: community?.joined, action: () => openCampus(community?.institution_id) },
    { label: 'Invite classmates', Icon: UserPlus, action: openInvites },
    { label: 'Find a study group', Icon: BookOpen, action: openStudyGroups },
    { label: 'Explore popular discussions', Icon: TrendingUp, action: openPopular },
    { label: 'Explore recommended students', Icon: Users, action: openRecommendations },
    { label: 'Browse discussion rooms', Icon: Hash, done: hasRoom, action: openRooms },
  ];
  return <section className="getting-started">
    <div className="page-intro">
      <h1>Welcome to Interoom</h1>
      <p>Choose what you’d like to do first. You can return to Getting started from your profile.</p>
    </div>
    <ul className="getting-started-tasks">
      {tasks.map(({ label, Icon, done, action }) => <li key={label}>
        <button type="button" onClick={action}>
          <span className="getting-started-icon"><Icon size={19} aria-hidden="true" /></span>
          <span>{label}</span>
          {done && <span className="getting-started-complete"><Check size={14} aria-hidden="true" /><span className="sr-only">Completed</span></span>}
          <ArrowRight size={16} aria-hidden="true" />
        </button>
      </li>)}
    </ul>
    <button type="button" className="text-button" onClick={onSkip}>Skip for now <ArrowRight size={15} aria-hidden="true" /></button>
  </section>;
}
