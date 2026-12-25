// Hash routes, so links can be shared and the back button works:
//   #/explore   #/judges   #/judges/MA/Name   #/verify   #/verify/MA-123   #/judge-portal   #/judge-portal/demo
import { useEffect, useState } from "react";

export type Route =
  | { page: "explore" }
  | { page: "judges"; state?: string; judge?: string }
  | { page: "verify"; recordId?: string }
  | { page: "portal"; demo?: boolean };

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").map((p) => decodeURIComponent(p));
  if (parts[0] === "judges") return { page: "judges", state: parts[1] || undefined, judge: parts[2] || undefined };
  if (parts[0] === "verify") return { page: "verify", recordId: parts[1] || undefined };
  if (parts[0] === "judge-portal") return { page: "portal", demo: parts[1] === "demo" };
  return { page: "explore" };
}

export function href(route: Route): string {
  switch (route.page) {
    case "judges":
      if (route.judge) return `#/judges/${encodeURIComponent(route.state || "MA")}/${encodeURIComponent(route.judge)}`;
      return route.state ? `#/judges/${encodeURIComponent(route.state)}` : "#/judges";
    case "verify":
      return route.recordId ? `#/verify/${encodeURIComponent(route.recordId)}` : "#/verify";
    case "portal":
      return route.demo ? "#/judge-portal/demo" : "#/judge-portal";
    default:
      return "#/explore";
  }
}

export function go(route: Route) {
  window.location.hash = href(route);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  useEffect(() => {
    const onHash = () => {
      setRoute(parseRoute(window.location.hash));
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return route;
}
