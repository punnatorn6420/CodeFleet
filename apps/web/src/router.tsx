import { type ReactNode, useSyncExternalStore } from 'react';

const moved = new Set<() => void>();
addEventListener('popstate', () => moved.forEach((tell) => tell()));
export function go(to: string) {
  history.pushState(null, '', to);
  moved.forEach((tell) => tell());
  scrollTo(0, 0);
}
const follow = (tell: () => void) => (moved.add(tell), () => void moved.delete(tell));
export const usePath = () => useSyncExternalStore(follow, () => location.pathname);

export function Link({ to, className, children, ...rest }: { to: string; className?: string; children: ReactNode; title?: string; 'aria-current'?: 'page' }) {
  return (
    <a href={to} className={className} {...rest} onClick={(event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.button) return;
      event.preventDefault();
      go(to);
    }}>
      {children}
    </a>
  );
}
