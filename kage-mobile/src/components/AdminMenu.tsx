import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';

import { useApi } from '@/lib/session';

import { ListSheet, SheetRow } from './ListSheet';
import { useToast } from './Toast';

/**
 * A detail page's ⋯ sheet (the square button after Download, as on web). `lead` rows (a show's
 * season actions) come first, for everyone; then, for admins, Refresh metadata and Unmatch (after a
 * confirmation) work; Edit metadata and Fix match need editor screens, so they say they're coming.
 */
export const AdminMenu = ({ kind, id, title, sub, visible, onClose, admin = true, lead = [] }: {
  kind: 'movie' | 'series';
  id: string;
  title: string;
  sub: string;
  visible: boolean;
  onClose: () => void;
  admin?: boolean;
  lead?: SheetRow[];
}) => {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const detailKey = [kind === 'movie' ? 'movie' : 'show', id];

  const refresh = () => {
    onClose();
    toast(`Refreshing metadata · ${title}`);
    api.titleRefresh(kind, id).then(
      () => {
        void queryClient.invalidateQueries({ queryKey: detailKey });
        toast(`Metadata refreshed · ${title}`);
      },
      (err: unknown) => toast(err instanceof Error ? err.message : 'Couldn’t refresh the metadata'),
    );
  };

  const unmatch = () => {
    setConfirm(false);
    api.titleUnmatch(kind, id).then(
      () => {
        toast(`Unmatched · ${title}`);
        void queryClient.invalidateQueries({ queryKey: ['home'] });
        void queryClient.invalidateQueries({ queryKey: ['movies'] });
        void queryClient.invalidateQueries({ queryKey: ['shows'] });
        queryClient.removeQueries({ queryKey: detailKey });
        if (router.canGoBack()) router.back();
        else router.navigate('/');
      },
      (err: unknown) => toast(err instanceof Error ? err.message : 'Couldn’t unmatch it'),
    );
  };

  const rows: SheetRow[] = [...lead, ...(admin ? [
    ...(lead.length ? [{ kind: 'header' as const, label: 'Manage' }] : []),
    { label: 'Edit metadata', right: 'SOON', onPress: () => { onClose(); toast('The metadata editor is coming soon'); } },
    { label: 'Refresh metadata', onPress: refresh },
    { label: 'Fix match', right: 'SOON', onPress: () => { onClose(); toast('Fix match is coming soon'); } },
    { label: 'Unmatch', danger: true, onPress: () => { onClose(); setConfirm(true); } },
  ] : [])];

  return (
    <>
      <ListSheet visible={visible} title={title} sub={sub} rows={rows} onClose={onClose} />
      <ListSheet
        visible={confirm}
        title={`Unmatch “${title}”?`}
        sub="Its files go back to Unmatched on the server"
        rows={[
          { label: 'Unmatch', danger: true, onPress: unmatch },
          { label: 'Cancel', onPress: () => setConfirm(false) },
        ]}
        onClose={() => setConfirm(false)}
      />
    </>
  );
};
