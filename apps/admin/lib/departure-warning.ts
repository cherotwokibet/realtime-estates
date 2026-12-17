/** Native cross-document departure only. No history patch, storage or authorization effect. */
export function installDepartureWarning(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  shouldWarn: () => boolean,
) {
  const leave = (event: BeforeUnloadEvent) => {
    if (!shouldWarn()) return;
    event.preventDefault();
    event.returnValue = '';
  };
  target.addEventListener('beforeunload', leave);
  return () => target.removeEventListener('beforeunload', leave);
}
