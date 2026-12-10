import { GoogleGenAI, Type } from '@google/genai';
import {
  FilmVisualBible,
  generateEdenFreeVisual,
  isEdenConfigured,
} from './edenVisualEngine';

export interface VisualCandidate {
  id: string;
  url: string;
  thumbUrl: string;
  title: string;
  description?: string;
  credit: string;
  source:
    | 'wikimedia'
    | 'wikipedia'
    | 'nasa'
    | 'flickr'
    | 'cleveland'
    | 'artic'
    | 'archive'
    | 'pexels'
    | 'pixabay';
  width?: number;
  height?: number;
  score: number;
}

export interface FetchedVisual {
  imageDataUrl: string;
  credit: string;
  matchedUrl: string;
  source: string;
  accuracyNote?: string;
  alternatives?: VisualCandidate[];
}

export const SAFE_IMAGE_HOSTS = new Set([
  'upload.wikimedia.org',
  'images-assets.nasa.gov',
  'www.artic.edu',
  'openaccess-cdn.clevelandart.org',
  'live.staticflickr.com',
  'images.pexels.com',
  'pixabay.com',
  'cdn.pixabay.com',
  'archive.org',
]);

export const VISUAL_LIBRARIES_INFO = [
  { id: 'all', name: 'All Real Libraries', countLabel: '100M+ visuals' },
  { id: 'wikimedia', name: 'Wikimedia Commons', countLabel: '110M+ documentary photos' },
  { id: 'flickr', name: 'Flickr Photography', countLabel: 'Real-world cinematography' },
  { id: 'wikipedia', name: 'Wikipedia Archives', countLabel: 'Exact entity photos' },
  { id: 'nasa', name: 'NASA Image Library', countLabel: 'Space & science HD' },
  { id: 'cleveland', name: 'Cleveland Museum Art', countLabel: '65K+ museum artworks' },
  { id: 'artic', name: 'Art Institute Chicago', countLabel: '130K+ fine art plates' },
  { id: 'archive', name: 'Internet Archive', countLabel: 'Historical film & photo' },
] as const;

// Strict anti-junk filter: blocks flags, emblems, icons, book covers, scans, maps, charts, plaques, screenshots
const JUNK_VISUAL_PATTERN =
  /\b(flag of|coat of arms|emblem|seal of|logo|wordmark|icon|locator map|blank map|map of|diagram|chart|graph|signature|autograph|stub|pictogram|symbol|commons-logo|wiki|ambox|disambig|question book|book cover|title page|frontispiece|page \d+|scan of|screenshot|plaque|gravestone|headstone|tombstone|signboard|road sign|stamp of|postage stamp|coin of|banknote|qr code|barcode|infographic|schematic|floor plan|blueprint scan)\b/i;

const CURIOSITY_BOOST_PATTERN =
  /\b(night|sunset|sunrise|twilight|golden|shadow|silhouette|aerial|panorama|eclipse|nebula|crater|launch|rocket|plume|temple|palace|ruins|ancient|storm|ocean|lighthouse|fog|mist|glow|dramatic|interior|cathedral|observatory|telescope|expedition|historic|vintage|cinematic|vista|horizon)\b/i;

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'into',
  'that',
  'this',
  'about',
  'over',
  'under',
  'near',
  'photo',
  'image',
  'picture',
  'scene',
  'film',
  'movie',
  'video',
  'shot',
  'view',
]);

// Fast in-memory search cache (10-min TTL, max 120 entries) to eliminate redundant network stalls
const searchCache = new Map<string, { at: number; items: VisualCandidate[] }>();
const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;

export function isSafeRemoteImageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return SAFE_IMAGE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export async function fetchVerifiedImageAsDataUrl(
  rawUrl: string
): Promise<{ dataUrl: string; mime: string; bytes: number } | null> {
  if (!isSafeRemoteImageUrl(rawUrl)) return null;
  try {
    const resp = await fetch(rawUrl, {
      headers: {
        'User-Agent': 'CinematicFilmStudio/3.0 (https://aistudio.google.com)',
        Accept: 'image/jpeg,image/png,image/webp,image/*;q=0.8',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(5500),
    });
    if (!resp.ok) return null;
    if (resp.url && !isSafeRemoteImageUrl(resp.url)) return null;
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (
      !contentType.startsWith('image/jpeg') &&
      !contentType.startsWith('image/png') &&
      !contentType.startsWith('image/webp')
    ) {
      return null;
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length < 6000 || buf.length > 7 * 1024 * 1024) return null;
    const mime = contentType.split(';')[0] || 'image/jpeg';
    return {
      dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
      mime,
      bytes: buf.length,
    };
  } catch {
    return null;
  }
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

/**
 * Strict Zero-False-Positive Accuracy & Curiosity Scorer.
 * Any candidate matching ZERO query tokens is immediately rejected (-100).
 */
function scoreCandidate(
  queryTokens: string[],
  titleAndDesc: string,
  width: number | undefined,
  height: number | undefined,
  aspectRatio: '16:9' | '9:16',
  baseBonus: number
): number {
  const lowerText = titleAndDesc.toLowerCase();
  if (JUNK_VISUAL_PATTERN.test(lowerText)) return -100;

  let matchedTokens = 0;
  for (const tok of queryTokens) {
    // Match whole word or strong stem prefix (e.g. "lunar" or "rocket")
    if (lowerText.includes(tok)) {
      matchedTokens++;
    }
  }

  // HARD ACCURACY GATE: never allow a zero-token-match photo to slip through!
  if (queryTokens.length > 0 && matchedTokens === 0) {
    return -100;
  }
  // For 3+ word specific queries, require at least 2 matching keywords (or 50% coverage) unless single-entity match
  const coverage = queryTokens.length > 0 ? matchedTokens / queryTokens.length : 1;
  if (queryTokens.length >= 3 && matchedTokens < 2 && baseBonus < 34) {
    return -60;
  }

  let score = baseBonus + matchedTokens * 22 + Math.round(coverage * 28);

  // Reward curiosity-triggering cinematic photography traits
  if (CURIOSITY_BOOST_PATTERN.test(lowerText)) {
    score += 14;
  }

  if (width && height) {
    if (width < 480 || height < 340) return -80;
    if (width >= 1100 || height >= 1100) score += 14;
    else if (width >= 800 || height >= 800) score += 7;

    const ratio = width / height;
    if (ratio > 3.2 || ratio < 0.3) return -70; // Reject ultra-thin banners
    if (aspectRatio === '9:16') {
      if (ratio >= 0.5 && ratio <= 1.2) score += 10;
      else if (ratio > 2.1) score -= 10;
    } else {
      if (ratio >= 1.15 && ratio <= 2.1) score += 10;
      else if (ratio < 0.65) score -= 10;
    }
  }
  return score;
}

async function searchWikipediaCandidates(
  query: string,
  aspectRatio: '16:9' | '9:16',
  queryTokens: string[]
): Promise<VisualCandidate[]> {
  try {
    const thumbSize = aspectRatio === '9:16' ? 1100 : 1360;
    const url = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
      query
    )}&gsrlimit=6&prop=pageimages|extracts&exintro=1&explaintext=1&exchars=160&piprop=thumbnail&pithumbsize=${thumbSize}&format=json&origin=*`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'CinematicFilmStudio/3.0' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            pageid?: number;
            index?: number;
            title?: string;
            extract?: string;
            thumbnail?: { source?: string; width?: number; height?: number };
          }
        >;
      };
    };
    const pages = Object.values(data.query?.pages || {}).sort(
      (a, b) => (a.index || 99) - (b.index || 99)
    );
    const out: VisualCandidate[] = [];
    for (const p of pages) {
      const src = p.thumbnail?.source || '';
      if (!src || !isSafeRemoteImageUrl(src)) continue;
      if (/\.(svg|gif|pdf|tif|tiff)$/i.test(src)) continue;
      const title = p.title || query;
      const desc = (p.extract || '').slice(0, 160);
      const sc = scoreCandidate(
        queryTokens,
        `${title} ${desc} ${src}`,
        p.thumbnail?.width,
        p.thumbnail?.height,
        aspectRatio,
        36 - (p.index || 1) * 3
      );
      if (sc < 10) continue;
      out.push({
        id: `wiki-${p.pageid || Math.random().toString(36).slice(2)}`,
        url: src,
        thumbUrl: src,
        title,
        description: desc,
        credit: `${title} · Wikipedia Archive`,
        source: 'wikipedia',
        width: p.thumbnail?.width,
        height: p.thumbnail?.height,
        score: sc,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchWikimediaCandidates(
  query: string,
  aspectRatio: '16:9' | '9:16',
  queryTokens: string[]
): Promise<VisualCandidate[]> {
  try {
    const thumbWidth = aspectRatio === '9:16' ? 1100 : 1360;
    const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(
      `${query} filetype:bitmap`
    )}&gsrlimit=12&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=${thumbWidth}&format=json&origin=*`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'CinematicFilmStudio/3.0' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            pageid?: number;
            title?: string;
            imageinfo?: Array<{
              url?: string;
              thumburl?: string;
              mime?: string;
              width?: number;
              height?: number;
              extmetadata?: { ImageDescription?: { value?: string } };
            }>;
          }
        >;
      };
    };
    const out: VisualCandidate[] = [];
    for (const p of Object.values(data.query?.pages || {})) {
      const info = p.imageinfo?.[0];
      if (!info) continue;
      const mime = (info.mime || '').toLowerCase();
      if (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp') continue;
      const imgUrl = info.thumburl || info.url || '';
      if (!imgUrl || !isSafeRemoteImageUrl(imgUrl)) continue;
      const cleanTitle = (p.title || '').replace(/^File:/i, '').replace(/\.[a-z0-9]+$/i, '');
      const desc = (info.extmetadata?.ImageDescription?.value || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 160);
      const sc = scoreCandidate(
        queryTokens,
        `${cleanTitle} ${desc}`,
        info.width,
        info.height,
        aspectRatio,
        32
      );
      if (sc < 10) continue;
      out.push({
        id: `commons-${p.pageid || Math.random().toString(36).slice(2)}`,
        url: imgUrl,
        thumbUrl: imgUrl,
        title: cleanTitle || query,
        description: desc,
        credit: `${cleanTitle.slice(0, 48)} · Wikimedia Commons`,
        source: 'wikimedia',
        width: info.width,
        height: info.height,
        score: sc,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchNasaCandidates(
  query: string,
  aspectRatio: '16:9' | '9:16',
  queryTokens: string[]
): Promise<VisualCandidate[]> {
  try {
    const url = `https://images-api.nasa.gov/search?q=${encodeURIComponent(
      query
    )}&media_type=image&page_size=8`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'CinematicFilmStudio/3.0' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      collection?: {
        items?: Array<{
          data?: Array<{ nasa_id?: string; title?: string; description?: string }>;
          links?: Array<{ href?: string; rel?: string; render?: string }>;
        }>;
      };
    };
    const out: VisualCandidate[] = [];
    for (const item of data.collection?.items || []) {
      const meta = item.data?.[0];
      const previewHref = item.links?.find((l) => l.render === 'image')?.href || '';
      if (!previewHref || !isSafeRemoteImageUrl(previewHref)) continue;
      const mediumHref = previewHref.replace('~thumb.jpg', '~medium.jpg');
      const finalUrl = isSafeRemoteImageUrl(mediumHref) ? mediumHref : previewHref;
      const title = meta?.title || query;
      const desc = (meta?.description || '').slice(0, 160);
      const sc = scoreCandidate(
        queryTokens,
        `${title} ${desc}`,
        1280,
        850,
        aspectRatio,
        35
      );
      if (sc < 10) continue;
      out.push({
        id: `nasa-${meta?.nasa_id || Math.random().toString(36).slice(2)}`,
        url: finalUrl,
        thumbUrl: previewHref,
        title,
        description: desc,
        credit: `${title.slice(0, 48)} · NASA Archive`,
        source: 'nasa',
        width: 1280,
        height: 850,
        score: sc,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchFlickrCandidates(
  query: string,
  aspectRatio: '16:9' | '9:16',
  queryTokens: string[]
): Promise<VisualCandidate[]> {
  try {
    const tags = tokenize(query).slice(0, 4).join(',');
    if (!tags) return [];
    const url = `https://www.flickr.com/services/feeds/photos_public.gne?format=json&nojsoncallback=1&tagmode=all&tags=${encodeURIComponent(
      tags
    )}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'CinematicFilmStudio/3.0' },
      signal: AbortSignal.timeout(3800),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      items?: Array<{
        title?: string;
        author?: string;
        tags?: string;
        media?: { m?: string };
      }>;
    };
    const out: VisualCandidate[] = [];
    for (const item of (data.items || []).slice(0, 10)) {
      const thumb = item.media?.m || '';
      if (!thumb) continue;
      const largeUrl = thumb.replace('_m.jpg', '_b.jpg');
      if (!isSafeRemoteImageUrl(largeUrl)) continue;
      const title = (item.title || '').trim() || query;
      // Skip generic camera filenames like IMG_4921 or DSC0123 unless strong tags
      if (/^(img|dsc|pxl|dcim|photo)[_-]?\d+$/i.test(title)) continue;
      const sc = scoreCandidate(
        queryTokens,
        `${title} ${item.tags || ''}`,
        1024,
        680,
        aspectRatio,
        24
      );
      if (sc < 15) continue;
      out.push({
        id: `flickr-${Math.random().toString(36).slice(2, 10)}`,
        url: largeUrl,
        thumbUrl: thumb,
        title,
        description: (item.tags || '').slice(0, 120),
        credit: `${title.slice(0, 44)} · Flickr Photography`,
        source: 'flickr',
        width: 1024,
        height: 680,
        score: sc,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchClevelandArtCandidates(
  query: string,
  aspectRatio: '16:9' | '9:16',
  queryTokens: string[]
): Promise<VisualCandidate[]> {
  try {
    const url = `https://openaccess-api.clevelandart.org/api/artworks/?q=${encodeURIComponent(
      query
    )}&has_image=1&limit=8`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'CinematicFilmStudio/3.0' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      data?: Array<{
        id?: number;
        title?: string;
        creation_date?: string;
        culture?: string[];
        images?: { web?: { url?: string; width?: string; height?: string } };
      }>;
    };
    const out: VisualCandidate[] = [];
    for (const art of data.data || []) {
      const imgUrl = art.images?.web?.url || '';
      if (!imgUrl || !isSafeRemoteImageUrl(imgUrl)) continue;
      const w = Number(art.images?.web?.width) || 900;
      const h = Number(art.images?.web?.height) || 700;
      const title = art.title || query;
      const desc = `${(art.culture || []).join(', ')} ${art.creation_date || ''}`.trim();
      const sc = scoreCandidate(queryTokens, `${title} ${desc}`, w, h, aspectRatio, 26);
      if (sc < 15) continue;
      out.push({
        id: `cma-${art.id || Math.random().toString(36).slice(2)}`,
        url: imgUrl,
        thumbUrl: imgUrl,
        title,
        description: desc,
        credit: `${title.slice(0, 42)} · Cleveland Museum of Art`,
        source: 'cleveland',
        width: w,
        height: h,
        score: sc,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchArticCandidates(
  query: string,
  aspectRatio: '16:9' | '9:16',
  queryTokens: string[]
): Promise<VisualCandidate[]> {
  try {
    const url = `https://api.artic.edu/api/v1/artworks/search?q=${encodeURIComponent(
      query
    )}&limit=8&fields=id,title,image_id,artist_title`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'CinematicFilmStudio/3.0' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      data?: Array<{ id?: number; title?: string; image_id?: string; artist_title?: string }>;
    };
    const out: VisualCandidate[] = [];
    for (const art of data.data || []) {
      if (!art.image_id) continue;
      const imgUrl = `https://www.artic.edu/iiif/2/${encodeURIComponent(
        art.image_id
      )}/full/960,/0/default.jpg`;
      if (!isSafeRemoteImageUrl(imgUrl)) continue;
      const title = art.title || query;
      const desc = art.artist_title || '';
      const sc = scoreCandidate(queryTokens, `${title} ${desc}`, 960, 720, aspectRatio, 25);
      if (sc < 15) continue;
      out.push({
        id: `artic-${art.id || art.image_id}`,
        url: imgUrl,
        thumbUrl: imgUrl,
        title,
        description: desc,
        credit: `${title.slice(0, 42)} · Art Institute of Chicago`,
        source: 'artic',
        width: 960,
        height: 720,
        score: sc,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchInternetArchiveCandidates(
  query: string,
  aspectRatio: '16:9' | '9:16',
  queryTokens: string[]
): Promise<VisualCandidate[]> {
  try {
    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
      `${query} AND mediatype:image`
    )}&fl[]=identifier,title&rows=6&output=json`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'CinematicFilmStudio/3.0' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      response?: { docs?: Array<{ identifier?: string; title?: string }> };
    };
    const out: VisualCandidate[] = [];
    for (const doc of data.response?.docs || []) {
      if (!doc.identifier) continue;
      const imgUrl = `https://archive.org/services/img/${encodeURIComponent(doc.identifier)}`;
      if (!isSafeRemoteImageUrl(imgUrl)) continue;
      const title = Array.isArray(doc.title) ? doc.title[0] : doc.title || query;
      const sc = scoreCandidate(queryTokens, title, 800, 600, aspectRatio, 18);
      if (sc < 15) continue;
      out.push({
        id: `ia-${doc.identifier}`,
        url: imgUrl,
        thumbUrl: imgUrl,
        title,
        credit: `${String(title).slice(0, 42)} · Internet Archive`,
        source: 'archive',
        width: 800,
        height: 600,
        score: sc,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchPexelsCandidates(
  query: string,
  aspectRatio: '16:9' | '9:16',
  queryTokens: string[]
): Promise<VisualCandidate[]> {
  const key = process.env.PEXELS_API_KEY?.trim();
  if (!key) return [];
  try {
    const orientation = aspectRatio === '9:16' ? 'portrait' : 'landscape';
    const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(
      query
    )}&per_page=8&orientation=${orientation}`;
    const res = await fetch(url, {
      headers: { Authorization: key },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      photos?: Array<{
        id?: number;
        width?: number;
        height?: number;
        photographer?: string;
        alt?: string;
        src?: { large2x?: string; large?: string; medium?: string };
      }>;
    };
    const out: VisualCandidate[] = [];
    for (const p of data.photos || []) {
      const imgUrl = p.src?.large2x || p.src?.large || '';
      if (!imgUrl || !isSafeRemoteImageUrl(imgUrl)) continue;
      const title = p.alt || query;
      const sc = scoreCandidate(queryTokens, title, p.width, p.height, aspectRatio, 42);
      if (sc < 10) continue;
      out.push({
        id: `pexels-${p.id}`,
        url: imgUrl,
        thumbUrl: p.src?.medium || imgUrl,
        title,
        credit: `${p.photographer || 'Stock'} · Pexels Cinema`,
        source: 'pexels',
        width: p.width,
        height: p.height,
        score: sc,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchPixabayCandidates(
  query: string,
  aspectRatio: '16:9' | '9:16',
  queryTokens: string[]
): Promise<VisualCandidate[]> {
  const key = process.env.PIXABAY_API_KEY?.trim();
  if (!key) return [];
  try {
    const orientation = aspectRatio === '9:16' ? 'vertical' : 'horizontal';
    const url = `https://pixabay.com/api/?key=${encodeURIComponent(key)}&q=${encodeURIComponent(
      query
    )}&image_type=photo&orientation=${orientation}&per_page=8&safesearch=true`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      hits?: Array<{
        id?: number;
        tags?: string;
        user?: string;
        largeImageURL?: string;
        webformatURL?: string;
        imageWidth?: number;
        imageHeight?: number;
      }>;
    };
    const out: VisualCandidate[] = [];
    for (const hit of data.hits || []) {
      const imgUrl = hit.largeImageURL || hit.webformatURL || '';
      if (!imgUrl || !isSafeRemoteImageUrl(imgUrl)) continue;
      const title = hit.tags || query;
      const sc = scoreCandidate(
        queryTokens,
        title,
        hit.imageWidth,
        hit.imageHeight,
        aspectRatio,
        38
      );
      if (sc < 10) continue;
      out.push({
        id: `pixabay-${hit.id}`,
        url: imgUrl,
        thumbUrl: hit.webformatURL || imgUrl,
        title,
        credit: `${hit.user || 'Artist'} · Pixabay`,
        source: 'pixabay',
        width: hit.imageWidth,
        height: hit.imageHeight,
        score: sc,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function searchAllVisualLibraries(params: {
  query: string;
  library?: string;
  aspectRatio?: '16:9' | '9:16';
  excludeUrls?: string[];
  limit?: number;
}): Promise<VisualCandidate[]> {
  const query = params.query.trim().slice(0, 120);
  if (!query) return [];
  const aspectRatio = params.aspectRatio === '9:16' ? '9:16' : '16:9';
  const library = params.library || 'all';
  const excludeSet = new Set((params.excludeUrls || []).slice(0, 60));

  const cacheKey = `${library}|${aspectRatio}|${query.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.at < SEARCH_CACHE_TTL_MS) {
    return cached.items.filter((it) => !excludeSet.has(it.url)).slice(0, params.limit || 24);
  }

  const queryTokens = tokenize(query);

  const isSpace =
    /\b(space|moon|lunar|mars|rocket|satellite|isro|nasa|orbit|galaxy|planet|chandrayaan|mangalyaan|astronaut|launch|solar|telescope|voyager|earth|cosmos|star|nebula|eclipse)\b/i.test(
      query
    );
  const isArtOrHistory =
    /\b(painting|art|empire|ancient|temple|king|queen|battle|war|century|colonial|renaissance|sculpture|portrait|manuscript|vintage|heritage|architecture|museum|dynasty|myth|legend|bronze|fresco)\b/i.test(
      query
    );

  const tasks: Promise<VisualCandidate[]>[] = [];

  if (library === 'all' || library === 'wikipedia') {
    tasks.push(searchWikipediaCandidates(query, aspectRatio, queryTokens));
  }
  if (library === 'all' || library === 'wikimedia') {
    tasks.push(searchWikimediaCandidates(query, aspectRatio, queryTokens));
  }
  if (library === 'nasa' || (library === 'all' && isSpace)) {
    tasks.push(searchNasaCandidates(query, aspectRatio, queryTokens));
  }
  if (library === 'all' || library === 'flickr') {
    tasks.push(searchFlickrCandidates(query, aspectRatio, queryTokens));
  }
  if (library === 'cleveland' || (library === 'all' && isArtOrHistory)) {
    tasks.push(searchClevelandArtCandidates(query, aspectRatio, queryTokens));
  }
  if (library === 'artic' || (library === 'all' && isArtOrHistory)) {
    tasks.push(searchArticCandidates(query, aspectRatio, queryTokens));
  }
  if (library === 'archive') {
    tasks.push(searchInternetArchiveCandidates(query, aspectRatio, queryTokens));
  }
  if (library === 'all') {
    tasks.push(searchPexelsCandidates(query, aspectRatio, queryTokens));
    tasks.push(searchPixabayCandidates(query, aspectRatio, queryTokens));
  }

  const settled = await Promise.all(tasks);
  const seenUrls = new Set<string>();
  const merged: VisualCandidate[] = [];

  for (const list of settled) {
    for (const item of list) {
      if (seenUrls.has(item.url)) continue;
      seenUrls.add(item.url);
      if (isSpace && item.source === 'nasa') item.score += 20;
      merged.push(item);
    }
  }

  merged.sort((a, b) => b.score - a.score);

  if (searchCache.size > 120) {
    const firstKey = searchCache.keys().next().value;
    if (firstKey) searchCache.delete(firstKey);
  }
  searchCache.set(cacheKey, { at: Date.now(), items: merged.slice(0, 32) });

  return merged.filter((it) => !excludeSet.has(it.url)).slice(0, params.limit || 24);
}

const VISION_QA_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    rankedIds: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        'Up to 3 candidate IDs ordered from BEST (pixel-verified accurate, crisp, visually curious, zero text-clutter/watermarks) to 3rd best. Return EMPTY [] if NONE of the images visually match the scene accurately!',
    },
    reason: {
      type: Type.STRING,
      description: 'Short 1-sentence explanation of why the winning photo visually matches and sparks curiosity.',
    },
  },
  required: ['rankedIds', 'reason'],
};

/**
 * Gemini Multimodal Vision QA Gatekeeper:
 * Downloads up to 4 candidate thumbnails and lets free-tier Gemini Vision inspect the ACTUAL pixels
 * (checking subject accuracy, visual intrigue, cropping, and rejecting watermarks/gibberish/off-topic photos).
 */
async function selectAccurateCuriousCandidates(params: {
  ai: GoogleGenAI;
  withRetry: <T>(models: string[], fn: (m: string) => Promise<T>) => Promise<T>;
  candidates: VisualCandidate[];
  scenePrompt: string;
  headline: string;
  emotionalBeat?: string;
  shotType?: string;
}): Promise<{ ordered: VisualCandidate[]; reason: string }> {
  const pool = params.candidates.slice(0, 10);
  if (pool.length === 0) return { ordered: [], reason: 'No candidates' };

  // Fetch up to 4 top candidate thumbnails in parallel so Gemini can inspect real pixels
  const topForVision = pool.slice(0, 4);
  const visionFetches = await Promise.all(
    topForVision.map(async (cand) => {
      try {
        const targetUrl = isSafeRemoteImageUrl(cand.thumbUrl) ? cand.thumbUrl : cand.url;
        const resp = await fetch(targetUrl, {
          headers: {
            'User-Agent': 'CinematicFilmStudio/3.0 (https://aistudio.google.com)',
            Accept: 'image/jpeg,image/png,image/webp,*/*;q=0.8',
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(3500),
        });
        if (!resp.ok) return null;
        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        if (!ct.startsWith('image/jpeg') && !ct.startsWith('image/png') && !ct.startsWith('image/webp')) {
          return null;
        }
        const buf = Buffer.from(await resp.arrayBuffer());
        if (buf.length < 2500 || buf.length > 2.5 * 1024 * 1024) return null;
        return {
          cand,
          mimeType: ct.split(';')[0] || 'image/jpeg',
          base64: buf.toString('base64'),
        };
      } catch {
        return null;
      }
    })
  );

  const inspected = visionFetches.filter(
    (x): x is { cand: VisualCandidate; mimeType: string; base64: string } => Boolean(x)
  );

  // Path A: True Multimodal Pixel-Inspection QA (when at least 1 thumbnail downloaded)
  if (inspected.length > 0) {
    try {
      const parts: Array<
        { text: string } | { inlineData: { mimeType: string; data: string } }
      > = [
        {
          text: `You are an Oscar-winning Documentary Picture Editor doing VISUAL PIXEL QA.
Inspect the attached candidate images carefully and pick the single MOST ACCURATE and MOST VISUALLY CURIOUS photograph for this scene.

SCENE CONTEXT:
- Headline: ${params.headline.slice(0, 120)}
- Story Moment: ${params.scenePrompt.slice(0, 320)}
- Shot Framing: ${params.shotType || 'cinematic documentary'}
- Emotional Tone: ${params.emotionalBeat || 'curious intrigue'}

STRICT PIXEL QA RULES:
1. LOOK AT THE ACTUAL PIXELS: Reject blurry scans, heavy text overlays, maps, diagrams, watermarks, boring blank walls, or images depicting the WRONG person/place/era.
2. CURIOSITY & IMPACT: Rank dramatic, atmospheric, clear, high-contrast images FIRST.
3. ZERO FALSE POSITIVES: If NONE of the images accurately depict this scene, return rankedIds: [] so our studio crafts a bespoke visual instead!`,
        },
      ];

      for (const item of inspected) {
        parts.push({
          text: `CANDIDATE id="${item.cand.id}" | source=${item.cand.source} | title="${item.cand.title.slice(0, 90)}"`,
        });
        parts.push({
          inlineData: {
            mimeType: item.mimeType,
            data: item.base64,
          },
        });
      }

      const resp = await params.withRetry(
        ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
        (model) =>
          params.ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts }],
            config: {
              responseMimeType: 'application/json',
              responseSchema: VISION_QA_SCHEMA,
            },
          })
      );

      const parsed = JSON.parse((resp.text || '{}').trim()) as {
        rankedIds?: string[];
        reason?: string;
      };
      const byId = new Map(inspected.map((x) => [x.cand.id, x.cand]));
      const picked: VisualCandidate[] = [];
      for (const id of parsed.rankedIds || []) {
        const found = byId.get(id);
        if (found) picked.push(found);
      }
      return {
        ordered: picked,
        reason: parsed.reason ? `Vision QA: ${parsed.reason}` : 'Gemini Vision pixel-verified match',
      };
    } catch {
      // Fall through to metadata gatekeeper below
    }
  }

  // Path B: Metadata Picture-Editor fallback if thumbnails failed fast timeout
  try {
    const catalogLines = pool
      .map(
        (c) =>
          `- id="${c.id}" | source=${c.source} | title="${c.title.slice(0, 90)}"${
            c.description ? ` | desc="${c.description.slice(0, 100)}"` : ''
          }`
      )
      .join('\n');

    const resp = await params.withRetry(
      ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
      (model) =>
        params.ai.models.generateContent({
          model,
          contents: `You are a Documentary Picture Editor selecting ONE accurate, visually curious photograph for a film scene.
Headline: ${params.headline.slice(0, 120)}
Scene: ${params.scenePrompt.slice(0, 300)}
Candidates:
${catalogLines}

Reject off-topic subjects, maps, scans, logos, or diagrams. Return rankedIds: [] if none match accurately.`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: VISION_QA_SCHEMA,
          },
        })
    );

    const parsed = JSON.parse((resp.text || '{}').trim()) as {
      rankedIds?: string[];
      reason?: string;
    };
    const byId = new Map(pool.map((c) => [c.id, c]));
    const picked: VisualCandidate[] = [];
    for (const id of parsed.rankedIds || []) {
      const found = byId.get(id);
      if (found) picked.push(found);
    }
    return { ordered: picked, reason: parsed.reason || '' };
  } catch {
    return {
      ordered: pool.filter((c) => c.score >= 55).slice(0, 3),
      reason: 'High-confidence keyword match',
    };
  }
}

function sanitizeSvgMarkup(raw: string): string | null {
  const match = raw.match(/<svg[\s\S]*?<\/svg>/i);
  if (!match) return null;
  let svg = match[0];
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/xlink:href\s*=\s*(['"])https?:[\s\S]*?\1/gi, '')
    .replace(/href\s*=\s*(['"])https?:[\s\S]*?\1/gi, '');
  if (!svg.includes('xmlns=')) {
    svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return svg;
}

/**
 * Crayon Capital Style Hand-Drawn Stick-Figure Illustrator:
 * Generates crisp, expressive 2D felt-tip ink stick-figure + wax-crayon metaphor SVGs
 * on warm cream sketchbook paper (#FBF8F1) — fast, 100% consistent, zero text distortion!
 */
export async function generateCrayonStickmanSvg(
  ai: GoogleGenAI,
  withRetry: <T>(models: string[], fn: (m: string) => Promise<T>) => Promise<T>,
  prompt: string,
  headline: string,
  aspectRatio: '16:9' | '9:16',
  emotionalBeat?: string
): Promise<FetchedVisual> {
  const vw = aspectRatio === '9:16' ? 720 : 1280;
  const vh = aspectRatio === '9:16' ? 1280 : 720;

  try {
    const response = await withRetry(
      ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
      (model) =>
        ai.models.generateContent({
          model,
          contents: `Draw a clean, witty, iconic "Crayon Capital" / "Wait But Why" style hand-drawn STICK-FIGURE explainer illustration as a pure SVG (viewBox="0 0 ${vw} ${vh}").

SCENE CONCEPT TO ILLUSTRATE: "${prompt.slice(0, 320)}"
HEADLINE CONTEXT (do NOT write text inside SVG): "${headline.slice(0, 120)}"
EMOTIONAL TONE: ${emotionalBeat || 'playful curiosity & lightbulb clarity'}

VISUAL STYLE BIBLE (CRITICAL):
1. BACKGROUND: Clean warm sketchbook paper <rect width="${vw}" height="${vh}" fill="#FBF8F1"/> with 2-3 very faint pencil notebook lines or a soft cream/yellow crayon wash blob behind the main action.
2. STICK-FIGURE CHARACTER(S): Draw 1 or 2 expressive minimalist stick-figure characters using bold organic hand-inked black strokes (stroke="#1C1917" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" fill="none"). Give them clear body language (pointing up, shocked hands on head, climbing a ladder, pushing a giant gear, holding a trophy/coin/chip/magnifying glass, balancing a scale) and simple cute dot-eyes + curved mouth expressions!
3. BOLD VISUAL METAPHOR PROP: Alongside the stickman, draw ONE unmistakable, oversized visual prop representing the exact scene concept (e.g., rising bar chart with red crayon arrow, glowing silicon microchip, vault with giant lock, oil barrel stack, diamond on pedestal, hourglass, giant domino chain, rocket taking off, brain with gears).
4. WAX CRAYON ACCENTS: Color ONLY 2-3 key focal areas using flat bright crayon fills (#EF4444 crimson red, #FACC15 golden yellow, #2563EB cobalt blue, #10B981 emerald green) with slightly offset hand-drawn strokes so it looks genuinely colored by hand with wax crayons.
5. COMPOSITION: Keep the main action well-centered inside the middle 70% of the canvas (generous clean cream margins around edges so it frames cleanly in both 9:16 and 16:9).
6. STRICTLY ZERO <text> elements, ZERO letters, ZERO numbers, ZERO markdown fences. Output ONLY valid <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}">...</svg>.`,
          config: {
            systemInstruction:
              'You are the lead illustrator of Crayon Capital, creating minimalist, hilarious, unforgettable black-ink stick-figure explainer drawings with bold wax-crayon accent colors.',
          },
        })
    );

    const svg = sanitizeSvgMarkup(response.text || '');
    if (svg && svg.length > 500) {
      return {
        imageDataUrl: `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`,
        credit: 'Crayon Explainer · Hand-Drawn Sketch',
        matchedUrl: `crayon-sketch:${Date.now()}`,
        source: 'crayon-sketch',
        accuracyNote: 'Hand-drawn Crayon Explainer stick-figure metaphor',
      };
    }
  } catch {
    // Crisp hand-drawn stickman fallback below
  }

  const cx = Math.round(vw * 0.42);
  const cy = Math.round(vh * 0.56);
  const rx = Math.round(vw * 0.65);
  const ry = Math.round(vh * 0.44);
  const fallbackCrayonSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}">
    <rect width="${vw}" height="${vh}" fill="#FBF8F1"/>
    <ellipse cx="${rx}" cy="${ry}" rx="${Math.round(vw * 0.14)}" ry="${Math.round(vh * 0.12)}" fill="#FEF08A" opacity="0.72"/>
    <line x1="${Math.round(vw * 0.12)}" y1="${cy + 145}" x2="${Math.round(vw * 0.88)}" y2="${cy + 140}" stroke="#1C1917" stroke-width="5" stroke-linecap="round" opacity="0.22"/>
    <!-- Expressive stickman pointing at glowing lightbulb -->
    <g stroke="#1C1917" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" fill="none">
      <circle cx="${cx}" cy="${cy - 92}" r="42" fill="#FBF8F1"/>
      <circle cx="${cx - 12}" cy="${cy - 98}" r="4" fill="#1C1917"/>
      <circle cx="${cx + 12}" cy="${cy - 98}" r="4" fill="#1C1917"/>
      <path d="M ${cx - 12} ${cy - 76} Q ${cx + 2} ${cy - 64} ${cx + 16} ${cy - 78}" stroke-width="5"/>
      <path d="M ${cx} ${cy - 50} Q ${cx - 4} ${cy + 5} ${cx + 2} ${cy + 52}"/>
      <path d="M ${cx} ${cy - 24} Q ${cx + 48} ${cy - 44} ${cx + 96} ${cy - 72}"/>
      <path d="M ${cx} ${cy - 20} Q ${cx - 44} ${cy + 4} ${cx - 56} ${cy + 36}"/>
      <path d="M ${cx + 2} ${cy + 52} Q ${cx - 24} ${cy + 98} ${cx - 40} ${cy + 138}"/>
      <path d="M ${cx + 2} ${cy + 52} Q ${cx + 30} ${cy + 96} ${cx + 44} ${cy + 138}"/>
    </g>
    <!-- Rising Crayon Chart & Lightbulb -->
    <g stroke="#1C1917" stroke-width="7" stroke-linecap="round" stroke-linejoin="round">
      <rect x="${rx - 86}" y="${cy + 45}" width="44" height="90" rx="4" fill="#2563EB" opacity="0.88"/>
      <rect x="${rx - 24}" y="${cy - 8}" width="44" height="143" rx="4" fill="#FACC15" opacity="0.92"/>
      <rect x="${rx + 38}" y="${cy - 82}" width="44" height="217" rx="4" fill="#EF4444" opacity="0.9"/>
      <path d="M ${rx - 104} ${cy + 18} Q ${rx - 18} ${cy - 28} ${rx + 78} ${cy - 124}" fill="none" stroke="#EF4444" stroke-width="8"/>
      <path d="M ${rx + 48} ${cy - 122} L ${rx + 82} ${cy - 128} L ${rx + 72} ${cy - 94}" fill="none" stroke="#EF4444" stroke-width="8"/>
    </g>
  </svg>`;

  return {
    imageDataUrl: `data:image/svg+xml;base64,${Buffer.from(fallbackCrayonSvg, 'utf8').toString('base64')}`,
    credit: 'Crayon Explainer · Sketchbook Art',
    matchedUrl: `crayon-fallback:${Date.now()}`,
    source: 'crayon-sketch',
    accuracyNote: 'Hand-drawn Crayon Explainer vector scene',
  };
}

/**
 * Reset Curiosity-Driven Cinema Key-Art Generator:
 * Produces rich, atmospheric, multi-layered documentary poster art (no boring generic circles or text!).
 */
export async function generateGeminiEditorialArt(
  ai: GoogleGenAI,
  withRetry: <T>(models: string[], fn: (m: string) => Promise<T>) => Promise<T>,
  prompt: string,
  headline: string,
  look: string,
  aspectRatio: '16:9' | '9:16',
  visualBible?: FilmVisualBible,
  shotType?: string,
  emotionalBeat?: string
): Promise<FetchedVisual> {
  if (look === 'crayon') {
    return generateCrayonStickmanSvg(ai, withRetry, prompt, headline, aspectRatio, emotionalBeat);
  }

  const vw = aspectRatio === '9:16' ? 720 : 1280;
  const vh = aspectRatio === '9:16' ? 1280 : 720;

  const paletteDirection =
    visualBible?.colorPalette ||
    (look === 'blueprint'
      ? 'deep Prussian navy, glowing cyan schematic light, silver rim highlights'
      : look === 'night'
      ? 'midnight obsidian indigo, warm molten amber glow, moonlit silver mist'
      : look === 'paper'
      ? 'warm sepia parchment, burnt sienna shadows, antique brass light'
      : 'dramatic chiaroscuro teal shadows, golden-hour amber rim light, rich cinematic contrast');

  try {
    const response = await withRetry(
      ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
      (model) =>
        ai.models.generateContent({
          model,
          contents: `Design a breathtaking, museum-grade CINEMA KEY-ART poster SVG illustration (viewBox="0 0 ${vw} ${vh}") that sparks intense visual curiosity for this exact documentary scene:

SCENE TO DEPICT: "${prompt.slice(0, 360)}"
CAMERA SHOT: ${shotType || 'dramatic cinematic establishing composition'}
EMOTIONAL MOOD: ${emotionalBeat || 'intriguing mystery and awe'}
COLOR PALETTE: ${paletteDirection}
ERA & SETTING: ${visualBible?.eraAndSetting || 'authentic cinematic realism'}

ART DIRECTION REQUIREMENTS (CRITICAL):
1. Build 4 distinct visual depth layers:
   - Layer 1 (Sky/Backdrop): Rich multi-stop <linearGradient> + <radialGradient> glowing light source (e.g., eclipse, spotlight cone, horizon flare, glowing nebula, moonlit mist).
   - Layer 2 (Distant Environment): Recognizable atmospheric silhouettes of the exact setting (e.g., mountain ridge, coastal palms, temple spires, launch gantry, city skyline, ancient columns, lunar craters).
   - Layer 3 (Hero Curiosity Subject): Detailed, unmistakable multi-path illustration of the EXACT central subject/moment described in the scene with dramatic rim-lighting highlights and cast shadows.
   - Layer 4 (Foreground Framing & Atmosphere): Framing vignette, subtle volumetric light rays (semi-transparent polygons/gradients), dust motes/stars, and dramatic depth.
2. Use crisp <path>, <polygon>, <g opacity="...">, <defs> gradients, and subtle <filter><feGaussianBlur/></filter> glow effects.
3. STRICTLY NO <text> elements, NO words, NO generic empty circles/bullseyes, NO markdown fences. Output ONLY valid <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}">...</svg>.`,
          config: {
            systemInstruction:
              'You are an Academy-Award-winning Mondo / Criterion Collection cinematic key-art illustrator crafting unforgettable, curiosity-sparking layered vector art.',
          },
        })
    );
    const svg = sanitizeSvgMarkup(response.text || '');
    if (svg && svg.length > 650) {
      return {
        imageDataUrl: `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`,
        credit: 'Cinema Key-Art · Curiosity Engine',
        matchedUrl: `cinema-keyart:${Date.now()}`,
        source: 'gemini-keyart',
        accuracyNote: 'Bespoke curiosity-crafted scene key-art',
      };
    }
  } catch {
    // Graceful atmospheric fallback below
  }

  const fallbackSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#090D16"/>
        <stop offset="55%" stop-color="#1B2336"/>
        <stop offset="100%" stop-color="#0C0A09"/>
      </linearGradient>
      <radialGradient id="beam" cx="50%" cy="38%" r="55%">
        <stop offset="0%" stop-color="#F59E0B" stop-opacity="0.42"/>
        <stop offset="50%" stop-color="#D97706" stop-opacity="0.14"/>
        <stop offset="100%" stop-color="#09090B" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="${vw}" height="${vh}" fill="url(#sky)"/>
    <polygon points="${vw * 0.5},${vh * 0.14} ${vw * 0.14},${vh} ${vw * 0.86},${vh}" fill="url(#beam)" opacity="0.75"/>
    <path d="M0 ${vh * 0.78} Q${vw * 0.25} ${vh * 0.68} ${vw * 0.5} ${vh * 0.74} T${vw} ${vh * 0.72} L${vw} ${vh} L0 ${vh} Z" fill="#111318"/>
    <path d="M0 ${vh * 0.86} Q${vw * 0.35} ${vh * 0.8} ${vw * 0.7} ${vh * 0.85} T${vw} ${vh * 0.82} L${vw} ${vh} L0 ${vh} Z" fill="#070709"/>
  </svg>`;
  return {
    imageDataUrl: `data:image/svg+xml;base64,${Buffer.from(fallbackSvg, 'utf8').toString('base64')}`,
    credit: 'Atmospheric Cinema Plate',
    matchedUrl: `fallback-svg:${Date.now()}`,
    source: 'fallback-svg',
  };
}

async function fetchArchiveCandidatesPool(params: {
  query: string;
  curiosityQuery?: string;
  aspectRatio: '16:9' | '9:16';
  excludeUrls?: string[];
}): Promise<VisualCandidate[]> {
  const searchTasks: Promise<VisualCandidate[]>[] = [];
  if (params.query.trim()) {
    searchTasks.push(
      searchAllVisualLibraries({
        query: params.query,
        library: 'all',
        aspectRatio: params.aspectRatio,
        excludeUrls: params.excludeUrls,
        limit: 12,
      })
    );
  }
  if (
    params.curiosityQuery?.trim() &&
    params.curiosityQuery.trim().toLowerCase() !== params.query.trim().toLowerCase()
  ) {
    searchTasks.push(
      searchAllVisualLibraries({
        query: params.curiosityQuery,
        library: 'all',
        aspectRatio: params.aspectRatio,
        excludeUrls: params.excludeUrls,
        limit: 10,
      })
    );
  }
  if (searchTasks.length === 0) return [];

  const pools = await Promise.all(searchTasks);
  const seen = new Set<string>(params.excludeUrls || []);
  const combined: VisualCandidate[] = [];
  for (const list of pools) {
    for (const c of list) {
      if (seen.has(c.url)) continue;
      seen.add(c.url);
      combined.push(c);
    }
  }
  combined.sort((a, b) => b.score - a.score);
  return combined;
}

/**
 * Entity-Aware Visual Accuracy & Crayon Explainer Engine:
 * 1. Crayon Explainer mode -> bespoke hand-drawn stick-figure + wax-crayon SVG art (or Eden Crayon SDXL when explicitly selected)
 * 2. Real-Photo Entity Intent -> parallel 100M+ real archive search + Gemini Multimodal Vision pixel QA (plus 1-click alternatives)
 * 3. Cinematic Scene Intent / Eden -> tight CLIP-optimal Eden Free SDXL ($0.00) + parallel archive alternatives for instant swapping
 * 4. Curiosity-Crafted Cinema Key-Art fallback so an off-topic photo NEVER appears
 */
export async function resolveBestVisual(params: {
  ai: GoogleGenAI;
  withRetry: <T>(models: string[], fn: (m: string) => Promise<T>) => Promise<T>;
  query: string;
  curiosityQuery?: string;
  prompt: string;
  headline: string;
  look: string;
  styleMode?: 'cinema' | 'crayon';
  visualIntent?: 'real-photo' | 'cinematic-scene' | 'crayon-sketch';
  aspectRatio: '16:9' | '9:16';
  visualSource: 'eden' | 'auto' | 'archive' | 'ai-art';
  excludeUrls?: string[];
  visualBible?: FilmVisualBible;
  narrativeRole?: string;
  shotType?: string;
  emotionalBeat?: string;
}): Promise<FetchedVisual> {
  const isCrayonMode =
    params.styleMode === 'crayon' ||
    params.look === 'crayon' ||
    params.visualIntent === 'crayon-sketch';

  // ROUTE A: Crayon Explainer Mode (Crayon Capital style)
  if (isCrayonMode && params.visualSource !== 'archive') {
    if (params.visualSource === 'eden' && isEdenConfigured()) {
      const edenCrayon = await generateEdenFreeVisual({
        prompt: params.prompt || params.query || params.headline,
        headline: params.headline,
        look: 'crayon',
        styleMode: 'crayon',
        visualIntent: 'crayon-sketch',
        aspectRatio: params.aspectRatio,
        visualBible: params.visualBible,
        narrativeRole: params.narrativeRole,
        shotType: params.shotType,
        emotionalBeat: params.emotionalBeat,
      });
      if (edenCrayon) {
        return {
          imageDataUrl: edenCrayon.imageDataUrl,
          credit: `${edenCrayon.credit} · Crayon`,
          matchedUrl: edenCrayon.matchedUrl,
          source: edenCrayon.source,
          accuracyNote: 'Eden Free SDXL Crayon Explainer render',
        };
      }
    }
    return generateCrayonStickmanSvg(
      params.ai,
      params.withRetry,
      params.prompt || params.query || params.headline,
      params.headline,
      params.aspectRatio,
      params.emotionalBeat
    );
  }

  // Decide Entity-Aware Priority:
  // - If visualIntent === 'real-photo' in auto mode -> verify REAL archive photos via Gemini Vision FIRST!
  // - If visualSource === 'eden' or (auto + non-real-photo + Eden configured) -> Eden Free SDXL FIRST (while gathering archive alternatives in parallel)!
  const preferArchiveFirst =
    params.visualSource === 'archive' ||
    (params.visualSource === 'auto' && params.visualIntent === 'real-photo');

  const shouldTryEdenFirst =
    !preferArchiveFirst &&
    (params.visualSource === 'eden' ||
      (params.visualSource === 'auto' && isEdenConfigured()));

  // ROUTE B: Eden Free SDXL First (with parallel lightweight archive lookup for 1-click alternatives)
  if (shouldTryEdenFirst && isEdenConfigured()) {
    const [edenResult, altPool] = await Promise.all([
      generateEdenFreeVisual({
        prompt: params.prompt || params.query || params.headline,
        headline: params.headline,
        look: params.look,
        styleMode: 'cinema',
        visualIntent: params.visualIntent,
        aspectRatio: params.aspectRatio,
        visualBible: params.visualBible,
        narrativeRole: params.narrativeRole,
        shotType: params.shotType,
        emotionalBeat: params.emotionalBeat,
      }),
      params.query.trim()
        ? fetchArchiveCandidatesPool({
            query: params.query,
            curiosityQuery: params.curiosityQuery,
            aspectRatio: params.aspectRatio,
            excludeUrls: params.excludeUrls,
          }).catch(() => [] as VisualCandidate[])
        : Promise.resolve([] as VisualCandidate[]),
    ]);

    if (edenResult) {
      return {
        imageDataUrl: edenResult.imageDataUrl,
        credit: edenResult.credit,
        matchedUrl: edenResult.matchedUrl,
        source: edenResult.source,
        accuracyNote: 'Eden Free SDXL bespoke scene render',
        alternatives: altPool.slice(0, 6),
      };
    }
  }

  // ROUTE C: Real Visual Libraries + Gemini Multimodal Vision Pixel QA
  if (params.visualSource !== 'ai-art' && (params.query.trim() || params.curiosityQuery?.trim())) {
    const combined = await fetchArchiveCandidatesPool({
      query: params.query,
      curiosityQuery: params.curiosityQuery,
      aspectRatio: params.aspectRatio,
      excludeUrls: params.excludeUrls,
    });

    if (combined.length > 0) {
      const judged = await selectAccurateCuriousCandidates({
        ai: params.ai,
        withRetry: params.withRetry,
        candidates: combined,
        scenePrompt: params.prompt || params.query,
        headline: params.headline || params.query,
        emotionalBeat: params.emotionalBeat,
        shotType: params.shotType,
      });

      for (const cand of judged.ordered) {
        const fetched = await fetchVerifiedImageAsDataUrl(cand.url);
        if (fetched) {
          return {
            imageDataUrl: fetched.dataUrl,
            credit: cand.credit,
            matchedUrl: cand.url,
            source: cand.source,
            accuracyNote: judged.reason || 'Gemini Vision pixel-verified photograph',
            alternatives: combined.slice(0, 8),
          };
        }
      }
    }
  }

  // ROUTE D: If Vision QA rejected inaccurate real photos and Eden is configured, craft bespoke Eden Free SDXL!
  if (!shouldTryEdenFirst && isEdenConfigured()) {
    const edenFallback = await generateEdenFreeVisual({
      prompt: params.prompt || params.query || params.headline,
      headline: params.headline,
      look: params.look,
      styleMode: isCrayonMode ? 'crayon' : 'cinema',
      visualIntent: params.visualIntent,
      aspectRatio: params.aspectRatio,
      visualBible: params.visualBible,
      narrativeRole: params.narrativeRole,
      shotType: params.shotType,
      emotionalBeat: params.emotionalBeat,
    });
    if (edenFallback) {
      return {
        imageDataUrl: edenFallback.imageDataUrl,
        credit: edenFallback.credit,
        matchedUrl: edenFallback.matchedUrl,
        source: edenFallback.source,
        accuracyNote: 'Eden Free SDXL bespoke fallback after Vision QA',
      };
    }
  }

  // ROUTE E: Bespoke Curiosity-Crafted Cinema Key-Art (or Crayon Sketch) — never shows an off-topic photo!
  return generateGeminiEditorialArt(
    params.ai,
    params.withRetry,
    params.prompt || params.query || params.headline,
    params.headline,
    params.look,
    params.aspectRatio,
    params.visualBible,
    params.shotType,
    params.emotionalBeat
  );
}
