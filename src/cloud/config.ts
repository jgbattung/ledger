import { readCloudConfig } from './readCloudConfig'

export const cloudConfig = readCloudConfig(import.meta.env)

/** Test builds only. LG-080 opens the cloud controls to production. */
export const cloudControlsVisible = cloudConfig?.environment === 'test'
