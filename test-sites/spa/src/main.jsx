import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

function useRoute() {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const go = (to) => {
    window.history.pushState({}, "", to);
    setPath(to);
  };
  return [path, go];
}

function Link({ to, go, children, ...rest }) {
  return (
    <a
      href={to}
      onClick={(event) => {
        event.preventDefault();
        go(to);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}

function App() {
  const [path, go] = useRoute();

  // Report every route (including the first) to the analytics tools.
  useEffect(() => {
    window.hj?.("stateChange", path);
    window.clarity?.("set", "page", path);
  }, [path]);

  return (
    <main>
      <h1>SPA test site</h1>
      <p>Hotjar and Microsoft Clarity, two routes, client-side navigation.</p>
      {path === "/about" ? (
        <p>This is the second route.</p>
      ) : (
        <Link to="/about" go={go} data-test-nav>
          Go to the second route
        </Link>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);
