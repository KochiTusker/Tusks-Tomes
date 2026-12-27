// Campaigns (server): the feature's front door. The list itself and where a
// campaign's files go are platform's (server/platform/campaigns.ts and
// campaignFolders.ts), because the library and the lore feature both use them.
export { campaignsRouter } from './routes/campaigns.js'
export { listCampaigns } from './services/campaigns.js'
