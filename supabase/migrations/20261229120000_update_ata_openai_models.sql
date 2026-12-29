ALTER TABLE public.omnia_ata_transcription_jobs
  ALTER COLUMN model SET DEFAULT 'gpt-transcribe';

ALTER TABLE public.omnia_ata_minuta_settings
  ALTER COLUMN model SET DEFAULT 'gpt-6.2-sol';

-- Atualiza a família escolhida e preserva IDs personalizados e versões históricas.
UPDATE public.omnia_ata_minuta_settings
SET model = CASE model
      WHEN 'gpt-5.6-sol' THEN 'gpt-6.2-sol'
      WHEN 'gpt-5.6-terra' THEN 'gpt-6.1-terra'
      WHEN 'gpt-5.6-luna' THEN 'gpt-6-luna'
    END,
    reasoning_effort = CASE
      WHEN model = 'gpt-5.6-sol' AND reasoning_effort = 'none' THEN 'low'
      ELSE reasoning_effort
    END
WHERE model IN ('gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna');
