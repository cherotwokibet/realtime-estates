import { useEffect, useRef } from 'react';
import { installDepartureWarning } from './departure-warning.ts';
/** Keep unsent private edits in memory; the browser owns leave/stay confirmation. */
export function useDepartureWarning(blocked: boolean) {
  const current = useRef(blocked);
  current.current = blocked;
  useEffect(() => installDepartureWarning(window, () => current.current), []);
}
