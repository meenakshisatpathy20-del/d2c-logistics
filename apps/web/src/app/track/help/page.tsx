import type { Metadata } from "next";
import { HelpView } from "./help-view";

export const metadata: Metadata = { title: "Help with your order" };

export default function CustomerHelpPage() {
  return <HelpView />;
}
