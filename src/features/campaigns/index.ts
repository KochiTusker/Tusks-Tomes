// Campaigns: the feature's front door.
// Other features import from here, never from a file inside this folder
// (rule d in engineering/tests/boundaries.test.ts).
export { CampaignChoice, CampaignSwitcher } from './components/CampaignChoice'
export { CampaignsCard } from './components/CampaignsCard'
export { fileUnder } from './lib/moveSession'
export { otherCampaignOpen, stopForOtherCampaign, useHoldCampaign, useOpenCampaign } from './lib/openCampaign'
