import { z } from 'zod';

export const lisdexamfetamineDoseSchema = z.object({
  at: z.string(),
  mg: z.number(),
  name: z.string().optional(),
  is_estimated: z.boolean().optional(),
});

export const lisdexamfetamineActiveResponseSchema = z.object({
  half_life_hours: z.number(),
  t_max_hours: z.number(),
  target_bedtime: z.string(),
  bedtime_at: z.string(),
  doses: z.array(lisdexamfetamineDoseSchema),
  active_mg_now: z.number(),
  at_bedtime_mg: z.number(),
  threshold_mg: z.number(),
  has_estimated_times: z.boolean(),
});

export type LisdexamfetamineDoseApi = z.infer<typeof lisdexamfetamineDoseSchema>;
export type LisdexamfetamineActiveResponse = z.infer<
  typeof lisdexamfetamineActiveResponseSchema
>;
