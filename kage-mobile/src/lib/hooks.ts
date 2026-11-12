import { useState } from 'react';

/** Pull-to-refresh state that only spins for the pull itself, not for background refetches. */
export const usePullRefresh = (refetch: () => Promise<unknown>) => {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = () => {
    setRefreshing(true);
    void refetch().finally(() => setRefreshing(false));
  };
  return { refreshing, onRefresh };
};
