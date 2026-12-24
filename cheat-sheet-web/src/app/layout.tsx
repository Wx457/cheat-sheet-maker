import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { Geist, Geist_Mono } from "next/font/google";
import React from "react";
import { SITE_URL } from "@/lib/site";
import "./globals.css";
import "katex/dist/katex.min.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Cheat Sheet Maker",
  description: "Turn ChatGPT conversations, web pages and PDFs into exam-ready cheat sheets.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {/* 非 dynamic：不读请求数据，cacheComponents 下无需 Suspense；登录态由客户端加载 */}
        <ClerkProvider>{children}</ClerkProvider>
      </body>
    </html>
  );
}
