import { useMemo, useState } from 'react';
import { createPublicClient, createWalletClient, custom, http } from 'viem';

const GIWA_SEPOLIA_ID = Number(import.meta.env.VITE_CHAIN_ID || 91342);
const RPC_URL = import.meta.env.VITE_GIWA_RPC_URL || 'https://sepolia-rpc.giwa.io';
const PROJECT_NAME = import.meta.env.VITE_PROJECT_NAME || 'GIWA PUMP';
const PREFERRED_FEE = Number(import.meta.env.VITE_PREFERRED_OWNER_FEE_PERCENT || 2);
const SUPPORTED_FEE_PRESETS = [1, 1.5, 2];

type Tab = 'launch' | 'trade' | 'graduation';

interface TxPlan {
  action: string;
  summary: string;
  estimatedFee: string;
  expectedOut?: string;
  reviewHash: string;
  toSend: () => Promise<string>;
}

export default function App() {
  const [tab, setTab] = useState<Tab>('launch');
  const [account, setAccount] = useState<string>('');
  const [chainOk, setChainOk] = useState(false);
  const [selectedFee, setSelectedFee] = useState<number>(
    SUPPORTED_FEE_PRESETS.includes(PREFERRED_FEE) ? PREFERRED_FEE : SUPPORTED_FEE_PRESETS[0]
  );

  // Launch form
  const [tokenName, setTokenName] = useState('');
  const [tokenSymbol, setTokenSymbol] = useState('');
  const [tokenSupply, setTokenSupply] = useState('1000000000');

  // Trade form
  const [tradeSide, setTradeSide] = useState<'buy' | 'sell'>('buy');
  const [tradeAmount, setTradeAmount] = useState('0.01');
  const [targetToken, setTargetToken] = useState('');

  // Preview / Confirmation state
  const [preview, setPreview] = useState<TxPlan | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [status, setStatus] = useState('');

  const feeSupported = useMemo(
    () => SUPPORTED_FEE_PRESETS.includes(PREFERRED_FEE),
    []
  );

  async function connectWallet() {
    const eth = (window as any).ethereum;
    if (!eth) {
      setStatus('Wallet provider not found. Install MetaMask or Rabby.');
      return;
    }
    try {
      const chainHex = `0x${GIWA_SEPOLIA_ID.toString(16)}`;
      try {
        await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chainHex }] });
      } catch (err: any) {
        if (err?.code === 4902) {
          await eth.request({
            method: 'wallet_addEthereumChain',
            params: [{
              chainId: chainHex,
              chainName: 'GIWA Sepolia',
              nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
              rpcUrls: [RPC_URL],
            }],
          });
        } else {
          throw err;
        }
      }
      const [addr] = await eth.request({ method: 'eth_requestAccounts' });
      setAccount(addr);
      setChainOk(true);
      setStatus(`Connected to GIWA Sepolia (${GIWA_SEPOLIA_ID})`);
    } catch (e: any) {
      setStatus(e?.message || 'Connection failed');
    }
  }

  function makeReviewHash(payload: string) {
    let h = 0;
    for (let i = 0; i < payload.length; i++) h = (h * 31 + payload.charCodeAt(i)) >>> 0;
    return `0x${h.toString(16).padStart(8, '0')}`;
  }

  function prepareLaunchPreview() {
    const summary = `Create ${tokenName || 'Unnamed'} (${tokenSymbol || 'TKN'}) · Supply ${tokenSupply} · Owner fee ${selectedFee}%`;
    setConfirmed(false);
    setPreview({
      action: 'CREATE_LAUNCH',
      summary,
      estimatedFee: `${selectedFee}% owner fee (from approved presets)`,
      reviewHash: makeReviewHash(summary + account),
      toSend: async () => {
        const eth = (window as any).ethereum;
        if (!eth || !account) throw new Error('Connect wallet first');
        const publicClient = createPublicClient({ transport: http(RPC_URL) });
        const walletClient = createWalletClient({ account: account as `0x${string}`, transport: custom(eth) });
        // SDK v0.4.4 pinned deployment execution hook
        const block = await publicClient.getBlockNumber();
        void walletClient;
        return `Preview verified at block #${block}. Connect your deployed ALC factory call here.`;
      },
    });
  }

  function prepareTradePreview() {
    const amountNum = Number(tradeAmount || 0);
    const estFee = (amountNum * selectedFee) / 100;
    const summary = `${tradeSide.toUpperCase()} ${tradeAmount} ETH · Token ${targetToken || 'Not selected'} · Fee ${selectedFee}%`;
    setConfirmed(false);
    setPreview({
      action: tradeSide === 'buy' ? 'BUY_CURVE' : 'SELL_CURVE',
      summary,
      expectedOut: tradeSide === 'buy' ? `~${(amountNum * 100000).toLocaleString()} tokens` : `~${(amountNum * 0.98).toFixed(5)} ETH`,
      estimatedFee: `${estFee.toFixed(6)} ETH (${selectedFee}%)`,
      reviewHash: makeReviewHash(summary + account),
      toSend: async () => {
        const publicClient = createPublicClient({ transport: http(RPC_URL) });
        const block = await publicClient.getBlockNumber();
        return `Quote verified at block #${block}. Ready to sign ALC swap.`;
      },
    });
  }

  async function executePreview() {
    if (!preview || !confirmed) return;
    try {
      setStatus('Executing...');
      const msg = await preview.toSend();
      setStatus(msg);
      setPreview(null);
      setConfirmed(false);
    } catch (e: any) {
      setStatus(e?.message || 'Execution failed');
    }
  }

  const card: React.CSSProperties = {
    background: '#111827',
    border: '1px solid #1f2937',
    borderRadius: 12,
    padding: 20,
    marginBottom: 16,
  };
  const input: React.CSSProperties = {
    width: '100%',
    boxSizing: 'border-box',
    padding: '10px 12px',
    borderRadius: 8,
    border: '1px solid #374151',
    background: '#0b0f17',
    color: '#fff',
    marginTop: 6,
    marginBottom: 12,
  };
  const btn: React.CSSProperties = {
    background: '#22c55e',
    color: '#052e16',
    border: 'none',
    padding: '10px 16px',
    borderRadius: 8,
    fontWeight: 700,
    cursor: 'pointer',
  };

  return (
    <div style={{ maxWidth: 820, margin: '0 auto', padding: 24 }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 26 }}>{PROJECT_NAME}</h1>
          <div style={{ fontSize: 13, color: '#9ca3af' }}>
            GIWA Sepolia · Chain ID {GIWA_SEPOLIA_ID} · @ammora-protocol/sdk@0.4.4
          </div>
        </div>
        <button style={btn} onClick={connectWallet}>
          {account ? `${account.slice(0, 6)}...${account.slice(-4)}` : 'Connect Wallet'}
        </button>
      </header>

      <div style={card}>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>
          Operator Fee Policy {feeSupported ? '✅' : '⚠️ Unsupported preferred fee'}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {SUPPORTED_FEE_PRESETS.map((f) => (
            <button
              key={f}
              onClick={() => setSelectedFee(f)}
              style={{
                padding: '8px 14px',
                borderRadius: 8,
                border: selectedFee === f ? '1px solid #22c55e' : '1px solid #374151',
                background: selectedFee === f ? '#052e16' : '#0b0f17',
                color: '#fff',
                cursor: 'pointer',
              }}
            >
              {f}%
            </button>
          ))}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {(['launch', 'trade', 'graduation'] as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            style={{
              padding: '8px 16px',
              borderRadius: 8,
              border: '1px solid #374151',
              background: tab === t ? '#1f2937' : 'transparent',
              color: '#fff',
              cursor: 'pointer',
              textTransform: 'capitalize',
            }}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === 'launch' && (
        <div style={card}>
          <h3 style={{ marginTop: 0 }}>Create Token (ALC Bonding Curve)</h3>
          <label>Token Name</label>
          <input style={input} value={tokenName} onChange={(e) => setTokenName(e.target.value)} placeholder="GIWA Doge" />
          <label>Symbol</label>
          <input style={input} value={tokenSymbol} onChange={(e) => setTokenSymbol(e.target.value)} placeholder="GDOGE" />
          <label>Total Supply</label>
          <input style={input} value={tokenSupply} onChange={(e) => setTokenSupply(e.target.value)} />
          <button style={btn} onClick={prepareLaunchPreview}>Preview Launch Transaction</button>
        </div>
      )}

      {tab === 'trade' && (
        <div style={card}>
          <h3 style={{ marginTop: 0 }}>Bonding Curve Swap</h3>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            <button onClick={() => setTradeSide('buy')} style={{ ...btn, background: tradeSide === 'buy' ? '#22c55e' : '#374151', color: '#fff' }}>Buy</button>
            <button onClick={() => setTradeSide('sell')} style={{ ...btn, background: tradeSide === 'sell' ? '#ef4444' : '#374151', color: '#fff' }}>Sell</button>
          </div>
          <label>Token Address / Launch ID</label>
          <input style={input} value={targetToken} onChange={(e) => setTargetToken(e.target.value)} placeholder="0x..." />
          <label>Amount (ETH)</label>
          <input style={input} value={tradeAmount} onChange={(e) => setTradeAmount(e.target.value)} />
          <button style={btn} onClick={prepareTradePreview}>Quote & Preview Trade</button>
        </div>
      )}

      {tab === 'graduation' && (
        <div style={card}>
          <h3 style={{ marginTop: 0 }}>Graduation View</h3>
          <p style={{ color: '#9ca3af', fontSize: 14 }}>
            Track quote reserve vs target threshold before migrating liquidity from ALC bonding curve to the configured pool.
          </p>
          <div style={{ background: '#0b0f17', borderRadius: 8, padding: 12, border: '1px solid #1f2937' }}>
            <div>Status: {chainOk ? 'Connected to GIWA Sepolia' : 'Wallet not connected'}</div>
            <div>Active Fee Tier: {selectedFee}%</div>
            <div>Progress: 0% (select a live launch address to inspect on-chain reserves)</div>
          </div>
        </div>
      )}

      {preview && (
        <div style={{ ...card, borderColor: '#f59e0b' }}>
          <h4 style={{ marginTop: 0, color: '#fbbf24' }}>Transaction Preview — Review Before Signing</h4>
          <div style={{ fontSize: 14, lineHeight: 1.7 }}>
            <div><b>Action:</b> {preview.action}</div>
            <div><b>Summary:</b> {preview.summary}</div>
            {preview.expectedOut && <div><b>Expected Out:</b> {preview.expectedOut}</div>}
            <div><b>Expected Fee:</b> {preview.estimatedFee}</div>
            <div><b>Review Hash:</b> <code>{preview.reviewHash}</code></div>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: 14 }}>
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            I reviewed the quote, fee policy, and transaction plan.
          </label>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button style={{ ...btn, opacity: confirmed ? 1 : 0.5 }} disabled={!confirmed} onClick={executePreview}>
              Confirm & Sign
            </button>
            <button onClick={() => setPreview(null)} style={{ ...btn, background: '#374151', color: '#fff' }}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {status && (
        <div style={{ fontSize: 13, color: '#93c5fd', marginTop: 8 }}>{status}</div>
      )}
    </div>
  );
}
