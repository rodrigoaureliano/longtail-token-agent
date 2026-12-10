export default function handler(req, res) {
  res.status(200).json({ proxy: true, keyConfigured: Boolean(process.env.COINGECKO_API_KEY) });
}
