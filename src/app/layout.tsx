import type { Metadata, Viewport } from "next";
import { IisorIntro } from "../components/intro/iisor-intro.tsx";
import "./globals.css";

export const metadata: Metadata = {
  title: "IISOR — Is It Really Opensource?",
  description: "Read-only review of release metadata for the packages in a manifest.",
};
export const viewport: Viewport = { colorScheme: "dark", themeColor: "#0E0406" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body><IisorIntro />{children}</body></html>;
}
