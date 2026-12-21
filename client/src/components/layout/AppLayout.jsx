import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Menu } from 'lucide-react';
import MobileBottomNav from './MobileBottomNav';
import Navbar from './Navbar';
import RightSidebar from './RightSidebar';
import Sidebar from './Sidebar';
// Like Reddit, these pages are full-width forms/lists without the right-hand rail.
const NO_RAIL = ['/notifications', '/submit', '/settings/profile', '/communities/create'];

export default function AppLayout() {
  const { pathname } = useLocation();
  // pinned = the sidebar is open and pushes the page. When it is collapsed, only a thin rail stays
  // and hovering that rail "peeks" the full sidebar on top of the page until the mouse leaves.
  const [pinned, setPinned] = useState(() => window.innerWidth >= 1024);
  const [hovering, setHovering] = useState(false);
  // The right rail element; pages can portal extra cards into it (e.g. "About community").
  const [railEl, setRailEl] = useState(null);
  const expanded = pinned || hovering;

  // On phones the sidebar is an overlay, so close it after navigating.
  useEffect(() => {
    if (window.innerWidth < 1024) setPinned(false);
  }, [pathname]);

  return (
    <>
      <Navbar onToggleSidebar={() => setPinned((p) => !p)} />

      {/* Mobile backdrop when overlay drawer is open */}
      {pinned && <div onClick={() => setPinned(false)} className="fixed inset-0 top-14 z-20 bg-black/50 lg:hidden" />}

      <div className="flex min-h-screen pt-14">
        {/* Desktop: sticky flex column so sidebar NEVER overlaps feed content.
            Mobile (< lg): fixed slide-in drawer with full dynamic viewport height. */}
        <div
          onMouseLeave={() => setHovering(false)}
          className={`shrink-0 transition-[width] duration-150 lg:sticky lg:top-14 lg:h-[calc(100dvh-3.5rem)] ${
            pinned ? 'lg:w-[270px]' : 'lg:w-12'
          }`}
        >
          <div
            onMouseEnter={() => setHovering(true)}
            className={`fixed bottom-0 left-0 top-14 z-30 h-[calc(100dvh-3.5rem)] overflow-hidden border-r border-line bg-app transition-[width,transform] duration-150 lg:relative lg:top-0 lg:h-full ${
              expanded ? 'w-[270px]' : 'w-12'
            } ${pinned ? 'translate-x-0' : 'max-lg:-translate-x-full'} ${expanded && !pinned ? 'lg:z-30 lg:shadow-2xl' : ''}`}
          >
            <Sidebar visible={expanded} />
          </div>
          <button
            onClick={() =>
              setPinned((p) => {
                if (p) setHovering(false);
                return !p;
              })
            }
            style={{ left: expanded ? 270 : 48 }}
            className="fixed top-[68px] z-40 hidden h-8 w-8 -translate-x-1/2 items-center justify-center rounded-full border border-line bg-app transition-[left] duration-150 hover:bg-hover lg:flex"
            aria-label={pinned ? 'Collapse sidebar' : 'Pin sidebar'}
          >
            <Menu size={16} />
          </button>
        </div>

        <div className="min-w-0 flex-1 pb-16 sm:pb-0">
          <div className="mx-auto flex max-w-[1100px] justify-center gap-6 px-3 py-4 sm:px-4">
            <main className="min-w-0 w-full max-w-[740px]">
              <Outlet context={{ railEl }} />
            </main>
            {!NO_RAIL.includes(pathname) && <RightSidebar slotRef={setRailEl} />}
          </div>
        </div>
      </div>

      <MobileBottomNav />
    </>
  );
}