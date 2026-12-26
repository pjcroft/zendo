import { ComputerPickCard, COMPUTER_PICK_RENDERER_ID } from "@/components/plugin/ComputerPickCard";
import { setPluginSlotRegistrations, type PluginRegistrationSet } from "@/lib/plugin-slots";

// Build 78: the computer pick's renderer used to be registered by the Connect plugin, which Zendo retired
// (tweak #11) — so the slot never existed and every pick showed "The plugin form is unavailable", with Cancel
// answering "run nothing" and the agent reporting the user declined. The card is small and self-contained, so
// the GUI registers it itself under the same plugin/renderer ids the server raises picks with
// (apps/server/src/services/cloudroom/computer-picks.ts) and the chat-card classification matches on.
// Registration is idempotent and cheap; the composer calls it again whenever a pick's slot is missing.
export const COMPUTER_PICK_PLUGIN_ID = "connect";

const REGISTRATIONS: PluginRegistrationSet = {
  homepageSections: [],
  settingsSections: [],
  navPanels: [],
  threadPanelActions: [],
  pendingInteractions: [{ id: COMPUTER_PICK_RENDERER_ID, component: ComputerPickCard }],
  sidebarFooterActions: [],
  fileOpeners: [],
  messageDirectives: [],
};

export function ensureComputerPickSlot(): void {
  setPluginSlotRegistrations(COMPUTER_PICK_PLUGIN_ID, REGISTRATIONS);
}
