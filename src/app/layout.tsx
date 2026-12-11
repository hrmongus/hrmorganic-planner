import type { Metadata } from "next";
import { Anton, Space_Grotesk, Unbounded } from "next/font/google";
import "./globals.css";

const anton = Anton({ weight: "400", subsets: ["latin", "latin-ext"], variable: "--font-anton" });
const unbounded = Unbounded({ weight: ["500", "700"], subsets: ["latin", "latin-ext"], variable: "--font-unbounded" });
const grotesk = Space_Grotesk({ weight: ["400", "500", "700"], subsets: ["latin", "latin-ext"], variable: "--font-grotesk" });

export const metadata: Metadata = { title: "hrmorganic planner · Propagandistan" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${anton.variable} ${unbounded.variable} ${grotesk.variable}`}>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
