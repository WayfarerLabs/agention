import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { stopStrayFileDrops } from "./attach/drop.tsx";
import { AttentionProvider, useAttention } from "./attention.tsx";
import { AuditWarning } from "./audit-warning.tsx";
import { ErrorBoundary, PageFailed } from "./boundary.tsx";
import { Failure, focusLanding, PageHeading, useScrollClearOf } from "./components.tsx";
import { DraftMarksProvider } from "./drafts/marks.tsx";
import { retryAgain, retryCopies } from "./drafts/sync.ts";
import { plural, Spoken } from "./format.tsx";
import { holdFocusThroughPresses } from "./held-presses.ts";
import { KeyboardProvider } from "./keyboard.tsx";
import { moveDrafts } from "./old-format/drafts.ts";
import { clearWhileOpen } from "./push/clearing.ts";
import { refreshDevice } from "./push/subscription.ts";
import { Link, navigate, safeReturnPath, useLocation } from "./router.tsx";
import { matchRoute, type Route } from "./routes.ts";
import { serverName } from "./server-name.ts";
import { SessionProvider, useSession } from "./session.tsx";
import { LinkPage } from "./views/LinkPage.tsx";
import { NotFound } from "./views/NotFound.tsx";
import { Sessions } from "./views/Sessions.tsx";
import { Settings } from "./views/Settings.tsx";
import { sectionBySlug } from "./views/settings/sections.ts";
import { SignIn } from "./views/SignIn.tsx";
import { goToTab, rememberTabs, type Tab, tabs, useTabHref } from "./tabs.ts";
import { Threads } from "./views/Threads.tsx";
import { NewThreadLauncher } from "./views/new-thread/NewThreadLauncher.tsx";
import { KeptDraftProvider } from "./views/sessions/KeptDraftNotice.tsx";

// The application: the browser's session, and the route's view.
export function App() {
  return (
    <SessionProvider>
      <Shell />
    </SessionProvider>
  );
}

// Routes anyone can open; every other route needs the operator signed in.
const isPublic = (route: Route) => route.name === "sign-in" || route.name === "link";

// routeAt reads the route at a path. The router reads a section of Settings
// by its slug alone, so a slug no section has is resolved here, to the page
// Agention does not have, as any other unknown path is.
function routeAt(pathname: string): Route {
  const route = matchRoute(pathname);
  return route.name === "settings-section" && sectionBySlug(route.section) === undefined
    ? { name: "not-found" }
    : route;
}

function Shell() {
  const session = useSession();
  const location = useLocation();
  const route = routeAt(location.pathname);
  const state = session.status.status === "ready" ? session.status.state : undefined;
  const here = location.pathname + location.search;

  // A page that has moved goes where it is now, signed in or not. Signed
  // out, a private route goes to sign-in, keeping where it was so signing in
  // comes back to it; signed in, the sign-in page goes there.
  const redirect =
    route.name === "moved"
      ? route.to + location.search
      : state === undefined
        ? undefined
        : !state.signed_in && !isPublic(route)
          ? `/sign-in?next=${encodeURIComponent(here)}`
          : state.signed_in && route.name === "sign-in"
            ? safeReturnPath(location.searchParams.get("next"))
            : undefined;
  useEffect(() => {
    if (redirect !== undefined) {
      navigate(redirect, { replace: true });
    }
  }, [redirect]);

  // A press on a control beside a resting bar lands where it was pressed
  // (holdFocusThroughPresses).
  useEffect(() => holdFocusThroughPresses(), []);

  // A file dropped where no page takes it does nothing, rather than the
  // browser leaving the page to open it (stopStrayFileDrops).
  useEffect(() => stopStrayFileDrops(), []);

  // While this device's notifications are on, its subscription is refreshed
  // with the server once signed in, as the page starts and after each in-app
  // sign-in, each of which brings a new CSRF token, and the drafts this
  // device keeps that the server has not confirmed, the copies of pages gone,
  // are taken care of (retryCopies), as they are again whenever the browser
  // comes back online. Each of those retries runs once more a few seconds
  // later, which hands over a copy that a page open here was too busy to take
  // as it opened. A refresh that fails, or a draft that fails to save, is
  // tried again at the next.
  const { csrf } = session;
  useEffect(() => {
    if (csrf === undefined) {
      return;
    }
    refreshDevice(csrf).catch(() => undefined);
    // Old format (agention#218): drafts under old keys move first.
    let active = true;
    let later: number | undefined;
    const retry = () => {
      if (!active) {
        return;
      }
      window.clearTimeout(later);
      later = window.setTimeout(() => void retryCopies(csrf), retryAgain);
      return retryCopies(csrf);
    };
    void moveDrafts().then(retry);
    const online = () => void retry();
    window.addEventListener("online", online);
    return () => {
      active = false;
      window.clearTimeout(later);
      window.removeEventListener("online", online);
    };
  }, [csrf]);

  // While signed in, the page closes this device's notifications of threads
  // that no longer need the operator.
  const signedIn = state?.signed_in === true;
  useEffect(() => (signedIn ? clearWhileOpen() : undefined), [signedIn]);

  // While signed in, the tabs remember where the operator leaves them on this
  // page (tabs.ts), and forget it whenever no one is signed in. A layout
  // effect, so memory starts as the signed-in page commits and a navigation
  // made before passive effects run still finds the place it left recorded.
  useLayoutEffect(() => (signedIn ? rememberTabs() : undefined), [signedIn]);

  if (session.status.status === "unreachable") {
    return (
      <Frame>
        <PageHeading>{serverName()}</PageHeading>
        <Failure failure={session.status.failure}>
          <button type="button" className="secondary" onClick={session.retry}>
            Try again
          </button>
        </Failure>
      </Frame>
    );
  }
  if (state === undefined || redirect !== undefined) {
    return <Frame>{null}</Frame>;
  }
  const operatorExists = state.signed_in || state.operator_exists;
  const nav = state.signed_in ? (
    <>
      <Navigation route={route} />
      <NewThreadLauncher />
    </>
  ) : undefined;
  // Each route gets a view of its own, loaded afresh, except that the thread
  // list and the threads share one, the Threads tab, and the sessions' rows
  // and the sessions another, the Sessions tab, each mounting afresh what it
  // shows. A query alone, such as the thread list's filter, is the view's to
  // follow.
  const threadsTab = route.name === "threads" || route.name === "thread";
  const sessionsTab =
    route.name === "sessions" || route.name === "session" || route.name === "registration";
  const view = threadsTab ? "threads" : sessionsTab ? "sessions" : location.pathname;
  const frame = (
    <Frame nav={nav} notice={state.signed_in ? <AuditWarning /> : undefined} view={view}>
      {route.name === "sign-in" ? (
        <SignIn operatorExists={operatorExists} />
      ) : route.name === "link" ? (
        <LinkPage operatorExists={operatorExists} />
      ) : threadsTab ? (
        <DraftMarksProvider>
          <Threads open={route.name === "thread" ? route : undefined} />
        </DraftMarksProvider>
      ) : sessionsTab ? (
        <DraftMarksProvider>
          <Sessions
            open={route.name === "session" || route.name === "registration" ? route : undefined}
          />
        </DraftMarksProvider>
      ) : (
        <View route={route} key={view} />
      )}
    </Frame>
  );
  return state.signed_in ? (
    <AttentionProvider>
      <KeyboardProvider>
        <KeptDraftProvider>{frame}</KeptDraftProvider>
      </KeyboardProvider>
    </AttentionProvider>
  ) : (
    frame
  );
}

function View({ route }: { route: Route }) {
  switch (route.name) {
    case "settings":
      return <Settings />;
    case "settings-section":
      return <Settings section={route.section} />;
    default:
      return <NotFound />;
  }
}

// The navigation's tabs (tabs.ts), each linking where it goes. A tab marks
// its own page as the page on screen, and a page within it as the current
// section only, since the tab links elsewhere.
function Navigation({ route }: { route: Route }) {
  return (
    <nav aria-label="Views">
      <ul>
        {tabs.map((tab) => (
          <li key={tab.to}>
            <TabLink tab={tab} route={route} />
          </li>
        ))}
      </ul>
    </nav>
  );
}

// TabLink is a tab's link, to where the tab goes as the page stands now
// (useTabHref), which a plain click follows with the state the tab keeps
// (goToTab).
function TabLink({ tab, route }: { tab: Tab; route: Route }) {
  return (
    <Link
      to={useTabHref(tab)}
      follow={() => goToTab(tab)}
      aria-current={
        tab.route === route.name ? "page" : tab.within.includes(route.name) ? "true" : undefined
      }
    >
      {tab.label}
      {tab.route === "threads" && <UnreadThreadsBadge />}
      {tab.route === "sessions" && <SessionsBadge />}
    </Link>
  );
}

// Each tab's badge counts what waits on the operator that its view clears,
// while anything does: on Threads, the unread threads, which reading or
// archiving clears; on Sessions, the registrations waiting for approval,
// which deciding clears, and the sessions with an error among their
// problems, which the notice on each open session says how to fix.
function UnreadThreadsBadge() {
  const threads = useAttention()?.data?.unread_threads ?? 0;
  return <Badge count={threads} spoken={plural(threads, "unread thread")} />;
}

function SessionsBadge() {
  const counts = useAttention()?.data;
  const registrations = counts?.pending_registrations ?? 0;
  const errors = counts?.failing_sessions ?? 0;
  const spoken = [
    ...(registrations === 0
      ? []
      : [`${plural(registrations, "registration")} waiting for approval`]),
    ...(errors === 0 ? [] : [`${plural(errors, "session")} with an error`]),
  ];
  return <Badge count={registrations + errors} spoken={spoken.join(", ")} />;
}

function Badge({ count, spoken }: { count: number; spoken: string }) {
  return count === 0 ? null : (
    <span className="badge">
      <Spoken shown={String(count)} spoken={spoken} />
    </span>
  );
}

// The root's property holding how tall the banner is, which the page's scroll
// padding, and the headers stuck beneath the banner, keep clear (styles.css,
// --banner-top).
const bannerHeight = "--banner-height";

// Frame is the page around every view, under a banner led by the server's
// name, which stays at the top of the screen as the page scrolls, giving the
// root its height (bannerHeight). After a navigation, focus moves to where it
// lands (focusLanding), so keyboard and screen reader users start there. view
// names the view on screen, which a page that failed to render gives way to
// when it changes. notice stands above every view, at the top of the page's
// content, in its flow, so it scrolls away with it.
function Frame({
  nav,
  notice,
  view,
  children,
}: {
  nav?: ReactNode;
  notice?: ReactNode;
  view?: string;
  children: ReactNode;
}) {
  const banner = useRef<HTMLElement>(null);
  useScrollClearOf(banner, bannerHeight);
  const main = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (main.current !== null) {
      focusLanding(main.current);
    }
  }, [pathname]);
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header ref={banner} className="banner">
        <Link to="/" className="brand">
          {serverName()}
        </Link>
        {nav}
      </header>
      <main id="main" ref={main} tabIndex={-1}>
        {/* Always there while signed in, so what measures the content
            beneath it sees a notice come and go. */}
        {notice !== undefined && <div className="notices">{notice}</div>}
        {/* A page that fails to render leaves the navigation standing, and
            going elsewhere starts afresh. */}
        <ErrorBoundary key={view ?? pathname} fallback={<PageFailed />}>
          {children}
        </ErrorBoundary>
      </main>
    </>
  );
}
