import { defineChain } from 'viem';

export const GIWA_CHAIN_ID = Number(import.meta.env.VITE_CHAIN_ID || 91342);
export const GIWA_RPC_URL = String(
  import.meta.env.VITE_GIWA_RPC_URL || 'https://sepolia-rpc.giwa.io'
).trim();

export const giwaSepolia = defineChain({
  id: GIWA_CHAIN_ID,
  name: 'GIWA Sepolia',
  nativeCurrency: {
    name: 'ETH',
    symbol: 'ETH',
    decimals: 18,
  },
  rpcUrls: {
    default: {
      http: [GIWA_RPC_URL],
    },
  },
  blockExplorers: {
    default: {
      name: 'GIWA Sepolia Explorer',
      url: 'https://sepolia-explorer.giwa.io',
    },
  },
  testnet: true,
});
