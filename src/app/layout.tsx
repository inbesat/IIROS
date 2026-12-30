import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PhantomSBOM release review",
  description: "Read-only review of release metadata for the packages in a manifest.",
};
export const viewport: Viewport = { colorScheme: "dark", themeColor: "#14171A" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
