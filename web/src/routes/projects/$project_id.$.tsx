import { createFileRoute } from "@tanstack/react-router";

// Every tab's URL. The parent route renders the workspace and reads the URL itself, so this renders
// nothing, and switching tabs never remounts the workspace.
export const Route = createFileRoute("/projects/$project_id/$")({});
