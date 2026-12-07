/**
 * Configuração dinâmica do Expo: parte do `app.json` e só acrescenta o arquivo
 * do Firebase para o push no Android.
 *
 * - Local: `./google-services.json` (fora do git).
 * - EAS: variável de arquivo `GOOGLE_SERVICES_JSON` (o EAS entrega o caminho
 *   do arquivo no build). Nada do Firebase entra no repositório.
 */

import type { ConfigContext, ExpoConfig } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => {
  if (!config.name || !config.slug) {
    throw new Error('app.json precisa de "name" e "slug".');
  }
  return {
    ...config,
    name: config.name,
    slug: config.slug,
    android: {
      ...config.android,
      googleServicesFile: process.env.GOOGLE_SERVICES_JSON ?? './google-services.json',
    },
  };
};
