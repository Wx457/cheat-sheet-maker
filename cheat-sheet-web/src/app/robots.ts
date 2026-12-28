import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/site'

// Only the public pages are meant for search. /courses and /editor need sign-in (bots get a noindex 404).
// /sign-in, /sign-up, /sign-out are NOT disallowed on purpose: the landing page links to /sign-in, and a
// disallowed URL can still be indexed from links without content ("Indexed without content" in Search
// Console). Those pages are crawlable and carry noindex instead (metadata in their page / layout).
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/courses', '/editor'],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  }
}
