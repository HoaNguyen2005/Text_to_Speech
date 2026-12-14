-- Remove only the retired catalog entry. Preserve recordings and job snapshots.
DELETE FROM tts_providers WHERE provider_id = 'edge';
