import type { Metadata, Viewport } from "next";
import { IirosIntro } from "../components/intro/iiros-intro.tsx";
import "./globals.css";

export const metadata: Metadata = {
  title: "IIROS — Is It Really Opensource?",
  description: "Read-only review of release metadata for the packages in a manifest.",
};
export const viewport: Viewport = { colorScheme: "dark", themeColor: "#0E0406" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body><IirosIntro />{children}</body></html>;
}
