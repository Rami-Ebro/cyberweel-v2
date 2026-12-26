import type { Metadata } from "next";
import { localizedPublicMetadata } from "@/lib/request-language";
import { HomePageClient } from "@/components/site/home-page-client";

const description =
  "تعرّف على CyberWeel ومنهجها في فهم المشكلة، تبسيط القرار، وتنفيذ حلول رقمية وعملية تساعد الأعمال على التقدم بثقة.";

const arabicMetadata: Metadata = {
  title: "عن CyberWeel: وضوح في القرار وتنفيذ عملي",
  description,
  alternates: {
    canonical: "/about",
  },
  openGraph: {
    title: "عن CyberWeel — وضوح، قرار، وتنفيذ عملي",
    description,
    url: "https://www.cyberweel.com/about",
  },
};

export async function generateMetadata(): Promise<Metadata> {
  return localizedPublicMetadata("about", arabicMetadata);
}

export default function AboutPage() {
  return <HomePageClient initialView="about" />;
}
