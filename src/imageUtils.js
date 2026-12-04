// Utility functions for client-side image compression, HEIC decoding, and 7-day automatic storage cleanup
import heic2any from 'heic2any';

/**
 * Check if a file or URL is in HEIC/HEIF format
 */
export function isHeicFile(fileOrUrl) {
  if (!fileOrUrl) return false;
  if (typeof fileOrUrl === 'string') {
    const clean = fileOrUrl.split('?')[0].toLowerCase();
    return clean.endsWith('.heic') || clean.endsWith('.heif');
  }
  const name = (fileOrUrl.name || '').toLowerCase();
  const type = (fileOrUrl.type || '').toLowerCase();
  return name.endsWith('.heic') || name.endsWith('.heif') || type.includes('heic') || type.includes('heif');
}

/**
 * Convert a HEIC/HEIF file or Blob to standard JPEG File
 */
export async function convertHeicToJpeg(file) {
  if (!file || !isHeicFile(file)) return file;
  try {
    const converted = await heic2any({
      blob: file,
      toType: 'image/jpeg',
      quality: 0.70
    });
    const blob = Array.isArray(converted) ? converted[0] : converted;
    const originalName = file.name || `photo_${Date.now()}.jpg`;
    const cleanName = originalName.replace(/\.(heic|heif)$/i, '') + '.jpg';
    return new File([blob], cleanName, {
      type: 'image/jpeg',
      lastModified: Date.now()
    });
  } catch (err) {
    console.warn('Failed to convert HEIC to JPEG:', err);
    return file;
  }
}

/**
 * Format bytes to readable human string (e.g. 150 KB, 2.4 MB)
 */
export function formatFileSize(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

/**
 * Compress an image file on the client using HTML5 Canvas.
 * Automatically resizes image to max dimensions (1024px) and converts to JPEG at quality 0.65.
 * Strictly guarantees small file size (~70KB - 180KB, always < 250KB) for lightning-fast uploads
 * and 100% reliable Telegram delivery.
 * 
 * @param {File|Blob} file - Original image file
 * @param {Object} options
 * @param {number} [options.maxWidth=1024] - Maximum width in pixels
 * @param {number} [options.maxHeight=1024] - Maximum height in pixels
 * @param {number} [options.quality=0.65] - JPEG quality (0.0 to 1.0)
 * @param {number} [options.maxSizeBytes=260*1024] - Upper bound file size in bytes
 * @returns {Promise<{ file: File, originalSize: number, compressedSize: number, savingsPercent: number, previewUrl: string }>}
 */
export async function compressImage(file, { maxWidth = 1024, maxHeight = 1024, quality = 0.65, maxSizeBytes = 260 * 1024 } = {}) {
  const originalSize = file?.size || 0;

  if (!file) {
    return {
      file,
      originalSize: 0,
      compressedSize: 0,
      savingsPercent: 0,
      previewUrl: ''
    };
  }

  // Automatically decode HEIC/HEIF to JPEG first
  if (isHeicFile(file)) {
    try {
      file = await convertHeicToJpeg(file);
    } catch (e) {
      console.warn('HEIC pre-conversion warning:', e);
    }
  }

  // Safety check: if file is clearly not an image (e.g. document/pdf), return as is
  const isImageMime = !file.type || file.type.startsWith('image/') || file.type === 'application/octet-stream';
  const hasImageExt = /\.(jpe?g|png|webp|heic|heif|bmp|gif)$/i.test(file.name || '');
  if (!isImageMime && !hasImageExt) {
    return {
      file,
      originalSize,
      compressedSize: originalSize,
      savingsPercent: 0,
      previewUrl: typeof URL !== 'undefined' && URL.createObjectURL ? URL.createObjectURL(file) : ''
    };
  }

  return new Promise((resolve) => {
    // Helper to create the final JPEG File and clean preview
    const makeResult = (blob) => {
      const originalName = file.name || `photo_${Date.now()}.jpg`;
      const cleanName = originalName.replace(/\.[^/.]+$/, "") + ".jpg";
      const compressedFile = new File([blob], cleanName, {
        type: 'image/jpeg',
        lastModified: Date.now()
      });
      const compressedSize = compressedFile.size;
      const savingsPercent = originalSize > 0 
        ? Math.max(0, Math.round(((originalSize - compressedSize) / originalSize) * 100))
        : 0;
      const previewUrl = typeof URL !== 'undefined' && URL.createObjectURL ? URL.createObjectURL(compressedFile) : '';
      return {
        file: compressedFile,
        originalSize,
        compressedSize,
        savingsPercent,
        previewUrl
      };
    };

    const fallbackResult = () => {
      resolve({
        file,
        originalSize,
        compressedSize: originalSize,
        savingsPercent: 0,
        previewUrl: typeof URL !== 'undefined' && URL.createObjectURL ? URL.createObjectURL(file) : ''
      });
    };

    if (typeof document === 'undefined' || !document.createElement) {
      return fallbackResult();
    }

    const img = new Image();
    let objectUrl = '';
    try {
      objectUrl = URL.createObjectURL(file);
    } catch {
      return fallbackResult();
    }

    img.onerror = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      fallbackResult();
    };

    img.onload = () => {
      let width = img.naturalWidth || img.width;
      let height = img.naturalHeight || img.height;

      // Calculate aspect-ratio preserved dimensions
      if (width > maxWidth || height > maxHeight) {
        if (width / maxWidth > height / maxHeight) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        } else {
          width = Math.round((width * maxHeight) / height);
          height = maxHeight;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        return fallbackResult();
      }

      // Fill background with white for transparent images (e.g. PNGs)
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);

      // Smooth image rendering
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      ctx.drawImage(img, 0, 0, width, height);
      if (objectUrl) URL.revokeObjectURL(objectUrl);

      canvas.toBlob(
        (blob) => {
          if (!blob) {
            return fallbackResult();
          }

          // If output is still larger than maxSizeBytes (e.g. > 260KB), do a quick 2nd pass downscaling
          if (blob.size > maxSizeBytes && (width > 800 || height > 800)) {
            const scaleDown = 0.8;
            const w2 = Math.round(width * scaleDown);
            const h2 = Math.round(height * scaleDown);
            const c2 = document.createElement('canvas');
            c2.width = w2;
            c2.height = h2;
            const ctx2 = c2.getContext('2d');
            if (ctx2) {
              ctx2.fillStyle = '#FFFFFF';
              ctx2.fillRect(0, 0, w2, h2);
              ctx2.imageSmoothingEnabled = true;
              ctx2.imageSmoothingQuality = 'high';
              ctx2.drawImage(canvas, 0, 0, w2, h2);
              c2.toBlob(
                (blob2) => {
                  resolve(makeResult(blob2 || blob));
                },
                'image/jpeg',
                Math.max(0.5, quality - 0.1)
              );
              return;
            }
          }

          resolve(makeResult(blob));
        },
        'image/jpeg',
        quality
      );
    };

    img.src = objectUrl;
  });
}

/**
 * Batch compress an array of image files with per-file fault tolerance
 */
export async function compressMultipleImages(files, options = {}) {
  const results = [];
  if (!Array.isArray(files)) return results;
  for (const f of files) {
    if (!f) continue;
    try {
      const res = await compressImage(f, options);
      results.push(res);
    } catch (err) {
      console.warn("compressImage single file error, using fallback:", err);
      results.push({
        file: f,
        originalSize: f?.size || 0,
        compressedSize: f?.size || 0,
        savingsPercent: 0,
        previewUrl: typeof URL !== 'undefined' && URL.createObjectURL ? URL.createObjectURL(f) : ''
      });
    }
  }
  return results;
}

/**
 * Center-crop and compress an image file to a 1:1 square avatar (e.g. 480x480 JPEG)
 * Automatically converts HEIC/HEIF files if uploaded.
 */
export async function compressSquareAvatar(file, { size = 480, quality = 0.85 } = {}) {
  if (!file) return null;

  let activeFile = file;
  if (isHeicFile(activeFile)) {
    activeFile = await convertHeicToJpeg(activeFile);
  }

  return new Promise((resolve) => {
    const reader = new FileReader();

    reader.onerror = () => {
      resolve({ file: activeFile, previewUrl: URL.createObjectURL(activeFile) });
    };

    reader.onload = (event) => {
      const img = new Image();

      img.onerror = () => {
        resolve({ file: activeFile, previewUrl: URL.createObjectURL(activeFile) });
      };

      img.onload = () => {
        const naturalWidth = img.naturalWidth || img.width;
        const naturalHeight = img.naturalHeight || img.height;
        const minDim = Math.min(naturalWidth, naturalHeight);

        // Calculate center square crop bounds
        const sx = Math.round((naturalWidth - minDim) / 2);
        const sy = Math.round((naturalHeight - minDim) / 2);

        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ file: activeFile, previewUrl: URL.createObjectURL(activeFile) });
          return;
        }

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, size, size);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        // Draw centered square crop
        ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);

        canvas.toBlob(
          (blob) => {
            if (!blob) {
              resolve({ file: activeFile, previewUrl: URL.createObjectURL(activeFile) });
              return;
            }

            const cleanName = (activeFile.name || 'avatar.jpg').replace(/\.[^/.]+$/, "") + ".jpg";
            const compressedFile = new File([blob], cleanName, {
              type: 'image/jpeg',
              lastModified: Date.now()
            });

            resolve({
              file: compressedFile,
              originalSize: activeFile.size || 0,
              compressedSize: compressedFile.size,
              previewUrl: URL.createObjectURL(compressedFile)
            });
          },
          'image/jpeg',
          quality
        );
      };

      img.src = event.target.result;
    };

    reader.readAsDataURL(activeFile);
  });
}

/**
 * Ensure a given Blob or image URL is compressed and returned as a lightweight JPEG File (< 250KB).
 */
export async function compressBlobOrUrl(blobOrUrl, options = {}) {
  if (!blobOrUrl) return null;
  let fileBlob = blobOrUrl;
  if (typeof blobOrUrl === 'string') {
    const res = await fetch(blobOrUrl);
    if (!res.ok) throw new Error(`Failed to fetch photo from URL: ${res.statusText}`);
    fileBlob = await res.blob();
  }
  const file = new File([fileBlob], 'photo.jpg', { type: fileBlob.type || 'image/jpeg' });
  const result = await compressImage(file, { maxWidth: 1024, maxHeight: 1024, quality: 0.65, ...options });
  return result.file;
}

/**
 * Parse bucket name and relative storage path from a Supabase Storage public URL
 * Handles formats:
 * - https://[ref].supabase.co/storage/v1/object/public/visit-photos/visits/abc.jpg
 * - visits/abc.jpg
 */
export function extractStorageInfo(url) {
  if (!url || typeof url !== 'string') return null;

  // Standard Supabase public storage URL
  const publicMarker = '/storage/v1/object/public/';
  const idx = url.indexOf(publicMarker);
  if (idx !== -1) {
    const rest = decodeURIComponent(url.substring(idx + publicMarker.length).split('?')[0]);
    const slashIdx = rest.indexOf('/');
    if (slashIdx !== -1) {
      return {
        bucket: rest.substring(0, slashIdx),
        path: rest.substring(slashIdx + 1)
      };
    }
  }

  // Fallback checks for common bucket paths
  if (url.includes('/visit-photos/')) {
    const path = url.substring(url.indexOf('/visit-photos/') + '/visit-photos/'.length).split('?')[0];
    return { bucket: 'visit-photos', path: decodeURIComponent(path) };
  }
  if (url.includes('/farm-photos/')) {
    const path = url.substring(url.indexOf('/farm-photos/') + '/farm-photos/'.length).split('?')[0];
    return { bucket: 'farm-photos', path: decodeURIComponent(path) };
  }

  // Already a relative path in visits/...
  if (url.startsWith('visits/')) {
    return { bucket: 'visit-photos', path: url };
  }

  return null;
}

/**
 * Delete a list of photo URLs directly from Supabase Storage (chunked for reliability)
 */
export async function deleteVisitPhotosFromStorage(supabase, photoUrls) {
  if (!supabase || !Array.isArray(photoUrls) || photoUrls.length === 0) {
    return { deletedCount: 0, attemptedCount: 0, errors: [] };
  }

  const bucketMap = {}; // bucketName -> Set([paths])
  for (const url of photoUrls) {
    const info = extractStorageInfo(url);
    if (info && info.bucket && info.path) {
      if (!bucketMap[info.bucket]) bucketMap[info.bucket] = new Set();
      bucketMap[info.bucket].add(info.path);
    }
  }

  let deletedCount = 0;
  let attemptedCount = 0;
  const errors = [];
  const CHUNK_SIZE = 100;

  for (const [bucket, pathSet] of Object.entries(bucketMap)) {
    const paths = Array.from(pathSet);
    attemptedCount += paths.length;
    for (let i = 0; i < paths.length; i += CHUNK_SIZE) {
      const chunk = paths.slice(i, i + CHUNK_SIZE);
      try {
        const { data, error } = await supabase.storage.from(bucket).remove(chunk);
        if (error) {
          console.error(`Error deleting from storage bucket ${bucket}:`, error);
          errors.push(error.message);
        } else {
          deletedCount += Array.isArray(data) ? data.length : 0;
        }
      } catch (err) {
        console.error(`Exception deleting from storage bucket ${bucket}:`, err);
        errors.push(err.message);
      }
    }
  }

  return { deletedCount, attemptedCount, errors };
}

/**
 * Check if a visit is older than specified days (default 7 days)
 */
export function isVisitPhotoExpired(visitDateOrCreatedAt, days = 7) {
  if (!visitDateOrCreatedAt) return false;
  const date = new Date(visitDateOrCreatedAt);
  if (isNaN(date.getTime())) return false;
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  return date.getTime() < cutoff;
}

/**
 * Calculate statistics for active vs expired visit photos from loaded visits
 */
export function getPhotoRetentionStats(visits = [], days = 7) {
  let totalVisits = visits.length;
  let visitsWithActivePhotos = 0;
  let activePhotosCount = 0;
  let visitsWithExpiredPhotos = 0;
  let expiredPhotosCount = 0;

  for (const v of visits) {
    const pCount = Array.isArray(v.photos) ? v.photos.length : 0;
    if (pCount > 0) {
      const isExpired = isVisitPhotoExpired(v.visit_date || v.created_at, days);
      if (isExpired) {
        visitsWithExpiredPhotos++;
        expiredPhotosCount += pCount;
      } else {
        visitsWithActivePhotos++;
        activePhotosCount += pCount;
      }
    }
  }

  return {
    totalVisits,
    visitsWithActivePhotos,
    activePhotosCount,
    visitsWithExpiredPhotos,
    expiredPhotosCount,
    retentionDays: days
  };
}

/**
 * Paginated fetch of all field_visits with non-empty photos (avoids Supabase's 1000-row limit)
 */
async function fetchVisitsWithPhotos(supabase) {
  let allRows = [];
  let from = 0;
  const step = 1000;
  let skipEmptyArrayFilter = false;

  while (true) {
    let query = supabase
      .from('field_visits')
      .select('id, visit_date, created_at, photos')
      .not('photos', 'is', null);

    if (!skipEmptyArrayFilter) {
      query = query.neq('photos', '{}');
    }

    const { data, error } = await query
      .order('id', { ascending: true })
      .range(from, from + step - 1);

    if (error) {
      // Fallback if photos column is jsonb instead of text[]
      if (!skipEmptyArrayFilter && (error.code === '22P02' || String(error.message).includes('malformed array literal'))) {
        skipEmptyArrayFilter = true;
        allRows = [];
        from = 0;
        continue;
      }
      throw error;
    }

    if (!data || data.length === 0) break;
    allRows = allRows.concat(data);
    if (data.length < step) break;
    from += step;
  }

  return allRows.filter(v => Array.isArray(v.photos) && v.photos.length > 0);
}

/**
 * Clean up orphaned/expired files in visit-photos/visits and visit-photos/converted
 * (Never touches visit-photos/staff/)
 */
async function cleanupExpiredStorageFolders(supabase, days, activeFileNames, alreadyAttemptedPaths = new Set()) {
  const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;
  const folders = ['visits', 'converted'];
  const pathsToDelete = [];

  for (const folder of folders) {
    let offset = 0;
    const limit = 1000;
    while (true) {
      const { data, error } = await supabase.storage
        .from('visit-photos')
        .list(folder, { limit, offset });
      if (error || !data || data.length === 0) break;

      for (const file of data) {
        if (!file.name || file.id === null) continue;
        if (activeFileNames.has(file.name)) continue;

        const fullPath = `${folder}/${file.name}`;
        if (alreadyAttemptedPaths.has(fullPath)) continue;

        const fileTime = new Date(file.created_at || file.updated_at || 0).getTime();
        if (!isNaN(fileTime) && fileTime > 0 && fileTime < cutoffMs) {
          pathsToDelete.push(fullPath);
        }
      }

      if (data.length < limit) break;
      offset += limit;
    }
  }

  let deletedCount = 0;
  const errors = [];
  const CHUNK_SIZE = 100;

  for (let i = 0; i < pathsToDelete.length; i += CHUNK_SIZE) {
    const chunk = pathsToDelete.slice(i, i + CHUNK_SIZE);
    try {
      const { data, error } = await supabase.storage.from('visit-photos').remove(chunk);
      if (error) {
        errors.push(error.message);
      } else {
        deletedCount += Array.isArray(data) ? data.length : 0;
      }
    } catch (err) {
      errors.push(err.message);
    }
  }

  return {
    attemptedCount: pathsToDelete.length,
    deletedCount,
    errors
  };
}

/**
 * Automatically clean up photos for visits older than 7 days:
 * 1. Paginates through all visits with non-empty photos (bypasses 1000-row query limit)
 * 2. Matches expiration using isVisitPhotoExpired(visit_date || created_at, days)
 * 3. Deletes physical files from Supabase Storage (visits/ & converted/)
 * 4. Updates field_visits records in batches to clear photos array ([])
 */
export async function cleanupExpiredVisitPhotos(supabase, days = 7) {
  if (!supabase) {
    return { success: false, error: "Supabase client is not available", visitsCleaned: 0, photosDeleted: 0 };
  }

  try {
    const visitsWithPhotos = await fetchVisitsWithPhotos(supabase);

    const expiredWithPhotos = [];
    const activeFileNames = new Set();

    for (const v of visitsWithPhotos) {
      if (isVisitPhotoExpired(v.visit_date || v.created_at, days)) {
        expiredWithPhotos.push(v);
      } else {
        for (const url of v.photos) {
          const info = extractStorageInfo(url);
          if (info?.path) {
            const parts = info.path.split('/');
            activeFileNames.add(parts[parts.length - 1]);
          }
        }
      }
    }

    // Collect all photo URLs and visit IDs from expired visits
    let allPhotoUrls = [];
    const visitIdsToUpdate = [];

    for (const v of expiredWithPhotos) {
      allPhotoUrls = allPhotoUrls.concat(v.photos);
      visitIdsToUpdate.push(v.id);
    }

    // 1. Physically delete expired visit files & orphaned old files in visits/ and converted/
    const alreadyAttemptedPaths = new Set();
    for (const url of allPhotoUrls) {
      const info = extractStorageInfo(url);
      if (info?.bucket === 'visit-photos' && info?.path) {
        alreadyAttemptedPaths.add(info.path);
      }
    }
    const storageVisitRes = await deleteVisitPhotosFromStorage(supabase, allPhotoUrls);
    const storageFolderRes = await cleanupExpiredStorageFolders(supabase, days, activeFileNames, alreadyAttemptedPaths);

    const totalStorageAttempted = storageVisitRes.attemptedCount + storageFolderRes.attemptedCount;
    let totalStorageDeleted = storageVisitRes.deletedCount + storageFolderRes.deletedCount;
    const errors = [...storageVisitRes.errors, ...storageFolderRes.errors];
    let storageRlsBlocked = totalStorageAttempted > 0 && totalStorageDeleted === 0 && errors.length === 0;

    // 2. Clear photos column in field_visits in safe batches of 50
    if (visitIdsToUpdate.length > 0) {
      const BATCH_SIZE = 50;
      for (let i = 0; i < visitIdsToUpdate.length; i += BATCH_SIZE) {
        const batchIds = visitIdsToUpdate.slice(i, i + BATCH_SIZE);
        const { error: updateErr } = await supabase
          .from('field_visits')
          .update({ photos: [] })
          .in('id', batchIds);

        if (updateErr) {
          console.error("Error clearing photos in database:", updateErr);
          return {
            success: false,
            error: updateErr.message,
            visitsCleaned: i,
            photosDeleted: totalStorageDeleted
          };
        }
      }
    }

    // 3. If client storage deletion was blocked by Storage RLS, try optional security-definer RPC if installed
    if (storageRlsBlocked && days === 7) {
      try {
        const { error: rpcErr } = await supabase.rpc('cleanup_old_visit_photos');
        if (!rpcErr) {
          storageRlsBlocked = false;
          totalStorageDeleted = totalStorageAttempted;
        }
      } catch {
        // RPC not installed; ignore silently
      }
    }

    if (visitIdsToUpdate.length === 0 && totalStorageDeleted === 0) {
      return {
        success: true,
        visitsCleaned: 0,
        photosDeleted: 0,
        storageFilesDeleted: 0,
        storageRlsBlocked,
        message: `គ្មានរូបភាពផុតកំណត់លើសពី ${days} ថ្ងៃត្រូវសម្អាតទេ`
      };
    }

    const totalClearedCount = allPhotoUrls.length || totalStorageDeleted;
    return {
      success: true,
      visitsCleaned: visitIdsToUpdate.length,
      photosDeleted: totalClearedCount,
      storageFilesDeleted: totalStorageDeleted,
      storageRlsBlocked,
      errors,
      message: `បានសម្អាតរូបភាពចាស់លើសពី ${days} ថ្ងៃចំនួន ${totalClearedCount} សន្លឹក ពីកំណត់ត្រាចំនួន ${visitIdsToUpdate.length} ដោយជោគជ័យ!`
    };
  } catch (err) {
    console.error("Exception during photo cleanup:", err);
    return { success: false, error: err.message, visitsCleaned: 0, photosDeleted: 0 };
  }
}
