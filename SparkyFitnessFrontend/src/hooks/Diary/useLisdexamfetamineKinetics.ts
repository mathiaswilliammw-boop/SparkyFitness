import { getActiveLisdexamfetamine } from '@/api/Diary/lisdexamfetamineService';
import { lisdexamfetamineKeys } from '@/api/keys/diary';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

export const useActiveLisdexamfetamineQuery = (
  date: string,
  enabled: boolean = true
) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: lisdexamfetamineKeys.active(date),
    queryFn: () => getActiveLisdexamfetamine(date),
    enabled: Boolean(date) && enabled,
    meta: {
      errorMessage: t(
        'diary.lisdexamfetamine.failedToLoad',
        'Failed to load lisdexamfetamine kinetics data.'
      ),
    },
  });
};
