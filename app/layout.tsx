import type { Metadata } from "next";
import { Public_Sans } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const font = Public_Sans({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "Prowider", template: "%s | Prowider" },
  description: "Send one enquiry and it reaches three service providers.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={font.className}>
      <body>
        <header className="site-header">
          <Link href="/" className="brand">Prowider</Link>
          <nav aria-label="Main">
            <Link href="/request-service">Request a service</Link>
            <Link href="/dashboard">Dashboard</Link>
            <Link href="/test-tools">Test tools</Link>
          </nav>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
