import { t } from '@/i18n';
import { createPlugin } from '@/utils';

import { backend } from './backend/service';
import { defaultConnectConfig } from './config';

export default createPlugin({
  name: () => t('plugins.connect.name'),
  description: () => t('plugins.connect.description'),
  restartNeeded: false,
  config: defaultConnectConfig,
  backend,
});
