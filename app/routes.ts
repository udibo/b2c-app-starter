import { index, layout, route } from "@react-router/dev/routes";
import type { RouteConfig } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  layout("routes/shell.tsx", [
    route("notes", "routes/notes.tsx"),
    route("notes/:noteId", "routes/note.tsx"),
    route("settings", "routes/settings.tsx", [
      index("routes/settings-profile.tsx"),
      route("notifications", "routes/settings-notifications.tsx"),
      route("security", "routes/settings-security.tsx"),
    ]),
  ]),
  route("*", "routes/not-found.tsx"),
] satisfies RouteConfig;
