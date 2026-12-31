"use client";

import { useIntroDone } from "../intro/intro-state.ts";
import { TextReveal } from "../ui/text-reveal.tsx";

/** The landing heading, revealed word by word once the intro curtain lifts. */
export function HeroHeading({ children }: { children: string }) {
  const ready = useIntroDone();
  return (
    <TextReveal as="h1" per="word" preset="fade-in-blur" speedReveal={1.2} speedSegment={0.5} delay={0.15} paused={!ready} emphasis={["ACTUALLY"]}>
      {children}
    </TextReveal>
  );
}
