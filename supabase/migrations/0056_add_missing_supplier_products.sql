-- Migration 0056: Add 25 missing supplier catalog products to public.products
-- Why: These 25 items from the supplier sheet ("المصرية لتوزيع المواد الغذائية")
-- were not present in public.products and were assigned sequential SKUs under
-- their existing category prefixes (0106, 0107, 0111, 0113, 0116, 0117, 0122, 0128).
--
-- Idempotent: rows are skipped if (owner_id, sku) already exists.
-- Tenant: yousefamr.dev@gmail.com (3a80520e-8243-4ac5-90dd-b21d7d067d48).
-- No schema or RLS changes; existing products and SKUs are untouched.
--
-- Rollback notes:
--   DELETE FROM public.products
--   WHERE owner_id = '3a80520e-8243-4ac5-90dd-b21d7d067d48'::uuid
--     AND sku IN (
--       '0106-0097', '0106-0098', '0106-0099',
--       '0107-0093',
--       '0111-0063', '0111-0064',
--       '0113-0063', '0113-0064', '0113-0065', '0113-0066', '0113-0067',
--       '0113-0068', '0113-0069', '0113-0070', '0113-0071', '0113-0072',
--       '0113-0073', '0113-0074', '0113-0075', '0113-0076', '0113-0077',
--       '0116-0013', '0117-0004', '0122-0020', '0128-0015'
--     );

INSERT INTO public.products (
  owner_id, name_ar, name_en, sku, category, unit, price, is_active,
  sort_order, min_stock_alert, expiry_date, batch_number
)
SELECT
  v.owner_id::uuid, v.name_ar, v.name_en, v.sku, v.category, v.unit,
  v.price::numeric(14,2), v.is_active, v.sort_order::int,
  v.min_stock_alert::numeric(14,4), v.expiry_date::date, v.batch_number
FROM (VALUES
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'في سفن بينك ليمونادا 300مل', 'V7 Pink Lemonade 300ml', '0106-0097', 'المياه الغازية', 'ربطة', 0, true, 892, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'في سفن ليمون لايم 300مل', 'V7 Lemon Lime 300ml', '0106-0098', 'المياه الغازية', 'ربطة', 0, true, 893, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'باور هورس مشروب الطاقة 355مل', 'Power Horse Energy Drink 355ml', '0106-0099', 'المياه الغازية', 'ربطة', 0, true, 894, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'الرحيق المختوم دبس رمان 350مل', 'Al-Raheeq Al-Makhtum Pomegranate Molasses 350ml', '0107-0093', 'الصلصات', 'كرتون', 0, true, 895, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'زيت صني خليط 5 لتر', 'Sunny Mixed Oil 5L', '0111-0063', 'الزيوت', 'كرتون', 0, true, 896, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'زيت سلايت عباد الشمس 2.25 لتر', 'Slight Sunflower Oil 2.25L', '0111-0064', 'الزيوت', 'كرتون', 0, true, 897, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'سمنه جنه نيوزيلندي 1.5ك', 'Janna New Zealand Ghee 1.5kg', '0113-0063', 'سمنات', 'كرتون', 0, true, 898, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'سمنه جنه نيوزيلندي 700جم', 'Janna New Zealand Ghee 700g', '0113-0064', 'سمنات', 'كرتون', 0, true, 899, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'سمنه الهانم صفراء 700جم', 'Al-Hanem Yellow Ghee 700g', '0113-0065', 'سمنات', 'كرتون', 0, true, 900, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'سمنه جنه صفراء 700جم', 'Janna Yellow Ghee 700g', '0113-0066', 'سمنات', 'كرتون', 0, true, 901, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'سمنه فيرن جولدن مكس 1.5ك', 'Fern Golden Mix Ghee 1.5kg', '0113-0067', 'سمنات', 'كرتون', 0, true, 902, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'سمنه فيرن جولدن مكس 700جم', 'Fern Golden Mix Ghee 700g', '0113-0068', 'سمنات', 'كرتون', 0, true, 903, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'سمنه قوت القلوب زبده اصلي 350جم', 'Qot Al-Qolob Original Butter Ghee 350g', '0113-0069', 'سمنات', 'كرتون', 0, true, 904, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'سمنه قوت القلوب زبده اصلي 1.5ك', 'Qot Al-Qolob Original Butter Ghee 1.5kg', '0113-0070', 'سمنات', 'كرتون', 0, true, 905, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'سمنه قوت القلوب زبده صفراء 1.5ك', 'Qot Al-Qolob Yellow Butter Ghee 1.5kg', '0113-0071', 'سمنات', 'كرتون', 0, true, 906, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'سمنه قوت القلوب زبده صفراء 650جم', 'Qot Al-Qolob Yellow Butter Ghee 650g', '0113-0072', 'سمنات', 'كرتون', 0, true, 907, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'سمنه قوت القلوب فلاحي 650جم', 'Qot Al-Qolob Falahi Ghee 650g', '0113-0073', 'سمنات', 'كرتون', 0, true, 908, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'سمنه قوت القلوب فلاحي 1.5ك', 'Qot Al-Qolob Falahi Ghee 1.5kg', '0113-0074', 'سمنات', 'كرتون', 0, true, 909, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'سمنه كريستال زبده صفراء 350جم', 'Crystal Yellow Butter Ghee 350g', '0113-0075', 'سمنات', 'كرتون', 0, true, 910, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'سمنه كريستال زبده صفراء 700جم', 'Crystal Yellow Butter Ghee 700g', '0113-0076', 'سمنات', 'كرتون', 0, true, 911, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'سمنه كريستال زبده صفراء 1.5ك', 'Crystal Yellow Butter Ghee 1.5kg', '0113-0077', 'سمنات', 'كرتون', 0, true, 912, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'سكر ابيض سايب 50ك', 'Bulk White Sugar 50kg', '0116-0013', 'سكر', 'قطعة', 0, true, 913, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'نشا اكسلنت 25ك', 'Excellent Starch 25kg', '0117-0004', 'نشا', 'قطعة', 0, true, 914, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'كورونا مسحوق شيكولاته 60جم', 'Corona Drinking Chocolate Powder 60g', '0122-0020', 'شيكولاته', 'كرتون', 0, true, 915, 10, NULL, NULL),
  ('3a80520e-8243-4ac5-90dd-b21d7d067d48', 'الرحيق المختوم عسل نحل 1ك', 'Al-Raheeq Al-Makhtum Clover Honey 1kg', '0128-0015', 'عسل', 'كرتون', 0, true, 916, 10, NULL, NULL)
) AS v(
  owner_id, name_ar, name_en, sku, category, unit, price, is_active,
  sort_order, min_stock_alert, expiry_date, batch_number
)
WHERE NOT EXISTS (
  SELECT 1 FROM public.products AS p
  WHERE p.owner_id = v.owner_id::uuid AND p.sku = v.sku
);
