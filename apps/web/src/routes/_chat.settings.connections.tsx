import { createFileRoute } from "@tanstack/react-router";

import { LocalServerSettings } from "../components/settings/LocalServerSettings";

export const Route = createFileRoute("/_chat/settings/connections")({
  component: LocalServerSettings,
});
