import { apiCall } from '@/api/api';
import type { LisdexamfetamineActiveResponse } from '@workspace/shared';

export const getActiveLisdexamfetamine = async (
  date: string
): Promise<LisdexamfetamineActiveResponse> => {
  const params = new URLSearchParams({ date });
  const response = await apiCall(
    `/v2/nutrition/lisdexamfetamine/active?${params.toString()}`,
    {
      method: 'GET',
    }
  );
  return response;
};
