// League image shown while league pages load.
// Separate from the app icon (pwa.logoUrl), which lives in ../pwa-icon.

import { NextRequest, NextResponse } from 'next/server';
import { mkdir, unlink, writeFile } from 'fs/promises';
import path from 'path';
import sharp from 'sharp';
import { requireLeagueAdmin } from '@/lib/auth-utils';
import { getLeagueIdBySlug } from '@/lib/league-utils';
import { updateLeagueSettings } from '@/lib/services/league-settings';

const UPLOAD_DIR = path.join(process.cwd(), 'public', 'uploads', 'league-images');
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
const ALLOWED_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/heic',
  'image/heif',
];
const IMAGE_SIZE = 512;

interface RouteParams {
  params: Promise<{ leagueSlug: string }>;
}

const filenameFor = (leagueId: number) => `league-${leagueId}.png`;

// POST - Upload league image
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { leagueSlug } = await params;
    const leagueId = await getLeagueIdBySlug(leagueSlug);
    const auth = await requireLeagueAdmin(leagueId ?? 0);
    if (auth.error) return auth.error;
    if (!leagueId) {
      return NextResponse.json({ error: 'League not found' }, { status: 404 });
    }

    const formData = await request.formData();
    const file = formData.get('image');

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }
    if (!ALLOWED_TYPES.includes(file.type)) {
      return NextResponse.json(
        { error: 'Invalid file type. Allowed: JPG, PNG, GIF, WebP, HEIC' },
        { status: 400 }
      );
    }
    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: 'File too large. Maximum size is 10MB' },
        { status: 400 }
      );
    }

    let processed: Buffer;
    try {
      // Fit the whole picture inside the square; empty space stays transparent
      processed = await sharp(Buffer.from(await file.arrayBuffer()))
        .rotate() // honor the photo's orientation tag
        .resize(IMAGE_SIZE, IMAGE_SIZE, {
          fit: 'contain',
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        })
        .png()
        .toBuffer();
    } catch (err) {
      console.error('League image processing error:', err);
      return NextResponse.json(
        { error: 'That image could not be read. Try a JPG or PNG.' },
        { status: 400 }
      );
    }

    const filename = filenameFor(leagueId);
    await mkdir(UPLOAD_DIR, { recursive: true });
    await writeFile(path.join(UPLOAD_DIR, filename), processed);

    const leagueImageUrl = `/api/uploads/league-images/${filename}?t=${Date.now()}`;
    await updateLeagueSettings(leagueId, { leagueImageUrl }, { playerUid: auth.session.user.uid, source: 'admin' });

    return NextResponse.json({ leagueImageUrl });
  } catch (error) {
    console.error('League image upload error:', error);
    return NextResponse.json({ error: 'Failed to upload image' }, { status: 500 });
  }
}

// DELETE - Remove league image (loading screens go back to the poker chip)
export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const { leagueSlug } = await params;
    const leagueId = await getLeagueIdBySlug(leagueSlug);
    const auth = await requireLeagueAdmin(leagueId ?? 0);
    if (auth.error) return auth.error;
    if (!leagueId) {
      return NextResponse.json({ error: 'League not found' }, { status: 404 });
    }

    await updateLeagueSettings(leagueId, { leagueImageUrl: null }, { playerUid: auth.session.user.uid, source: 'admin' });
    // May not exist, e.g. when the saved image was an external URL
    await unlink(path.join(UPLOAD_DIR, filenameFor(leagueId))).catch(() => {});

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('League image delete error:', error);
    return NextResponse.json({ error: 'Failed to delete image' }, { status: 500 });
  }
}
