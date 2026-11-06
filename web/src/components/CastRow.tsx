import { useEffect, useState } from 'react';
import { posterTone } from '../lib/format';
import { ICastMember } from '../types';
import { Carousel } from './Carousel';
import { Bone } from './Skeleton';

const CastPhoto = ({ member }: { member: ICastMember }) => {
  const [ready, setReady] = useState(!member.photoUrl);
  useEffect(() => { setReady(!member.photoUrl); }, [member.photoUrl]);
  return (
    <div
      className="cast relative mx-auto mb-3 h-[136px] w-[136px] overflow-hidden rounded-full transition-[box-shadow] hover:shadow-[0_0_0_2px_#E8BC5A]"
      style={member.photoUrl ? undefined : { background: posterTone(member.name, 0.03, 0.44) }}
    >
      {member.photoUrl ? (
        <>
          {ready ? null : <Bone className="absolute inset-0 rounded-full" />}
          <img
            src={member.photoUrl}
            alt=""
            className={`art-edge ${ready ? '' : 'opacity-0'}`}
            onLoad={() => setReady(true)}
          />
        </>
      ) : null}
    </div>
  );
};

export const CastRow = ({ cast }: { cast?: ICastMember[] | null }) => {
  if (!cast?.length) return null;
  return (
    <Carousel title="Cast" gapClass="gap-6" headerClass="mb-5">
      {cast.map((member) => (
        <div key={`${member.name}:${member.role}`} className="w-[136px] shrink-0 text-center">
          <CastPhoto member={member} />
          <div className="line-clamp-2 min-h-10 text-sm font-medium leading-snug">{member.name}</div>
          <div className="mt-0.5 line-clamp-2 min-h-8 text-xs leading-snug text-text-3">{member.role}</div>
        </div>
      ))}
    </Carousel>
  );
};
