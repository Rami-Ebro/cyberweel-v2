import type { Metadata } from "next";
import { localizedPublicMetadata, requestLanguage } from "@/lib/request-language";
import { HomePageClient } from "@/components/site/home-page-client";
import { launchCopy } from "@/components/sections/launch-home-copy";

const description =
  "تساعد CyberWeel الشركات على فهم التحديات الرقمية والتشغيلية، اتخاذ قرارات أوضح، وبناء المواقع والأنظمة والأتمتة والحماية التي تحتاجها المرحلة التالية.";

const arabicMetadata: Metadata = {
  title: "حلول رقمية عملية للأعمال",
  description,
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "CyberWeel — حلول رقمية عملية للأعمال",
    description,
    url: "https://www.cyberweel.com/",
  },
};

export async function generateMetadata(): Promise<Metadata> {
  return localizedPublicMetadata("home", arabicMetadata);
}

export default async function Home() {
  const lang = await requestLanguage();
  const faqItems: ReadonlyArray<readonly [string, string]> = launchCopy[lang].faq.items;
  const faqLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqItems.map(([name, text]) => ({
      "@type": "Question",
      name,
      acceptedAnswer: {
        "@type": "Answer",
        text,
      },
    })),
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqLd) }}
      />
      <HomePageClient />
    </>
  );
}
