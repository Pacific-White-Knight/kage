import { getJson } from '../api';
import { useSpoken } from '../store/spoken';
import { IAudioCollectionDetail } from '../types';

/** Where Continue starts: the saved spot, else the first part (a finished collection starts over). */
export const audioResumePoint = (detail: IAudioCollectionDetail) => {
  const resume = detail.progress.resume;
  const index = resume ? Math.max(0, detail.parts.findIndex((part) => part.id === resume.partId)) : 0;
  return { index, position: resume ? resume.position : 0 };
};

export const audioPlayDetail = (detail: IAudioCollectionDetail, from?: { index: number; position?: number }) => {
  if (!detail.parts.length) return;
  const at = from || audioResumePoint(detail);
  useSpoken.getState().start(detail, detail.parts, at.index, at.position || 0);
};

/** Continue a collection from a card (loads its parts first). */
export const audioPlayCollection = async (collectionId: string) => {
  const detail = await getJson<IAudioCollectionDetail>(`/api/audio-library/collections/${collectionId}`);
  audioPlayDetail(detail);
};
