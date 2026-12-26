import type { Metadata, Viewport } from "next";
import { requestLanguage } from "@/lib/request-language";
import { LEGACY_LANGUAGE_BOOTSTRAP, LEGACY_LANGUAGE_GUARD } from "@/lib/legacy-language-bootstrap";
import { Inter, Cormorant_Garamond, Noto_Sans_Arabic, Amiri } from "next/font/google";
import "./globals.css";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { DashboardI18nProvider } from "@/components/dashboard-i18n-provider";
import { ProjectCreationExperience } from "@/components/project-creation-experience";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
  preload: false,
});

const cormorant = Cormorant_Garamond({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
  display: "swap",
  preload: false,
});

const notoSansArabic = Noto_Sans_Arabic({
  variable: "--font-arabic",
  subsets: ["arabic"],
  display: "swap",
  // English pages should not preload hundreds of KB of Arabic glyphs.
  // CSS still requests the font immediately when Arabic text uses it.
  preload: false,
});

const amiri = Amiri({
  variable: "--font-display-arabic",
  subsets: ["arabic"],
  weight: ["400", "700"],
  display: "swap",
  preload: false,
});

const siteTitle = "CyberWeel — From where you are… to where you want to be";
const siteDescription =
  "CyberWeel helps businesses understand digital and operational challenges, make sound decisions, and build the websites, systems, automation, and protection their next stage genuinely needs.";

export const metadata: Metadata = {
  metadataBase: new URL("https://www.cyberweel.com"),
  title: {
    default: siteTitle,
    template: "%s · CyberWeel",
  },
  description: siteDescription,
  keywords: [
    "CyberWeel",
    "digital solutions",
    "business systems",
    "web development",
    "SaaS development",
    "process automation",
    "artificial intelligence",
    "cybersecurity",
    "financial analysis",
    "business decision support",
  ],
  authors: [{ name: "CyberWeel" }],
  creator: "CyberWeel",
  manifest: "/site.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/favicon-16.png", sizes: "16x16", type: "image/png" },
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    other: [{ rel: "mask-icon", url: "/logo.svg", color: "#111827" }],
  },
  openGraph: {
    title: siteTitle,
    description: siteDescription,
    url: "https://www.cyberweel.com",
    siteName: "CyberWeel",
    type: "website",
    locale: "ar_AR",
    alternateLocale: ["en_US"],
    images: [
      {
        url: "/og-image.png",
        width: 1344,
        height: 768,
        alt: "CyberWeel — clarity, decision, and practical execution",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "CyberWeel",
    description:
      "Understand the problem. Make the right decision. Build what the business genuinely needs.",
    images: ["/og-image.png"],
  },
};

export const viewport: Viewport = {
  themeColor: "#111827",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const initialLang = await requestLanguage();
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "CyberWeel",
    url: "https://www.cyberweel.com",
    logo: "https://www.cyberweel.com/logo.png",
    description: siteDescription,
    slogan: "From where you are… to where you want to be.",
    email: "hello@cyberweel.com",
    knowsAbout: [
      "Websites and digital platforms",
      "SaaS and custom business systems",
      "Mobile applications",
      "Process automation and artificial intelligence",
      "Cybersecurity and digital protection",
      "Financial analysis and decision support",
      "Brand positioning and conversion journeys",
      "Dynamic QR codes and smart links",
    ],
  };

  const websiteLd = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "CyberWeel",
    url: "https://www.cyberweel.com/",
    description: siteDescription,
    inLanguage: ["ar", "en"],
    publisher: {
      "@type": "Organization",
      name: "CyberWeel",
      url: "https://www.cyberweel.com",
    },
  };

  return (
    <html lang={initialLang} dir={initialLang === "ar" ? "rtl" : "ltr"} suppressHydrationWarning>
      <head>
        <style>{LEGACY_LANGUAGE_GUARD}</style>
        {initialLang === "ar" && <script dangerouslySetInnerHTML={{ __html: LEGACY_LANGUAGE_BOOTSTRAP }} />}
      </head>
      <body
        className={`${inter.variable} ${cormorant.variable} ${notoSansArabic.variable} ${amiri.variable} font-sans antialiased bg-background text-foreground`}
      >
        <div data-legacy-english-loading data-no-dashboard-translate role="status" aria-live="polite">Loading CyberWeel…</div>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteLd) }}
        />
        <DashboardI18nProvider initialLang={initialLang}>{children}</DashboardI18nProvider>
        <ProjectCreationExperience />
        <Sonner />
        <SpeedInsights />
      </body>
    </html>
  );
}
