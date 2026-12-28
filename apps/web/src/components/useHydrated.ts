import { useSyncExternalStore } from 'react';

const never = () => () => {};

/** False in the built page, and while React takes it over: nothing of the browser is known then. */
export const useHydrated = (): boolean =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
