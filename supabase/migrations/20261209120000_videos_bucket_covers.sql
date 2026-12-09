-- The "videos" bucket accepted only video/mp4, so the cover picture (videos/<id>.jpg, the YouTube thumbnail made by the
-- Video workflow) was refused with 400 on every render since covers were added. Allow JPEG covers too.
update storage.buckets set allowed_mime_types = array['video/mp4', 'image/jpeg'] where id = 'videos';
