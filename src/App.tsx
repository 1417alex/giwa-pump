import { useMemo, useState } from 'react';
import * as AmmoraSDK from '@ammora-protocol/sdk';
import { type Address } from 'viem';
import {
  executeConfirmedTx,
  formatEthBalance,
  inspectAmmoraDeployment,
  planCreateLaunch,
  planCurveMigration,
  planRegisterConfig,
  publicClient,
  quoteAndPlanCurveTrade,
  switchToGiwaSepolia,
  type TxPlan,
} from './ammora/ammoraClient';
import { GIWA_CHAIN_ID, giwaSepolia } from './config/giwaSepolia';

const PROJECT_NAME = import.meta.env.VITE_PROJECT_NAME || 'GIWA PUMP';
const PREFERRED_FEE = Number(import.meta.env.VITE_PREFERRED_OWNER_FEE_PERCENT || 2);
const SUPPORTED_FEE_PRESETS = [1, 1.5, 2];

type Tab = 'config' | 'launch' | 'trade' | 'graduation';

export default function App() {
  if (!(window as any).__ammoraLogged) {
    (window as any).__ammoraLogged = true;
    const keys = Object.keys(AmmoraSDK);
    console.log(
      'AMMORA_MATCHES:',
      keys.filter((k) =>
        /launch|catalog|deploy|giwa|registry|factory|config|curve|alc|build|plan|quote/i.test(k)
      )
    );
    console.log(
      'ALCClient proto:',
      Object.getOwnPropertyNames((AmmoraSDK as any).ALCClient?.prototype || {})
    );
  }

  const deployment = useMemo(() => inspectAmmoraDeployment(), []);

  const [tab, setTab] = useState<Tab>('launch');
  const [account, setAccount] = useState<Address | null>(null);
  const [ethBalance, setEthBalance] = useState<string>('');
  const [selectedFee, setSelectedFee] = useState<number>(
    SUPPORTED_FEE_PRESETS.includes(PREFERRED_FEE) ? PREFERRED_FEE : SUPPORTED_FEE_PRESETS[0]
  );

  // Config form
  const [totalSupply, setTotalSupply] = useState('1000000000');
  const [graduationTargetEth, setGraduationTargetEth] = useState('2');

  // Launch form
  const [configId, setConfigId] = useState('0');
  const [tokenName, setTokenName] = useState('');
  const [tokenSymbol, setTokenSymbol] = useState('');
  const [metadataUri, setMetadataUri] = useState('');

  // Trade form
  const [tradeSide, setTradeSide] = useState<'buy' | 'sell'>('buy');
  const [curveAddress, setCurveAddress] = useState('');
  const [tradeAmount, setTradeAmount] = useState('0.01');
  const [slippageBps, setSlippageBps] = useState('100');
  const [quoteInfo, setQuoteInfo] = useState<{ quoted: string; minOut: string } | null>(null);

  // Graduation form
  const [gradCurveAddress, setGradCurveAddress] = useState('');

  // Preview / Confirmation state
  const [preview, setPreview] = useState<TxPlan | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [txHash, setTxHash] = useState('');

  const feeSupported = useMemo(() => SUPPORTED_FEE_PRESETS.includes(PREFERRED_FEE), []);
  const feeBps = Math.round(selectedFee * 100);

  async function connectWallet() {
    const eth = (window as unknown as { ethereum?: any }).ethereum;
    if (!eth) {
      setStatus('Wallet provider not found. Install MetaMask or Rabby.');
      return;
    }
    try {
      setStatus('Switching to GIWA Sepolia...');
      await switchToGiwaSepolia();
      const [addr] = (await eth.request({ method: 'eth_requestAccounts' })) as Address[];
      setAccount(addr);
      const bal = await publicClient.getBalance({ address: addr });
      setEthBalance(formatEthBalance(bal));
      setStatus(`Connected: ${addr}`);
    } catch (e: any) {
      setStatus(e?.message || 'Connection failed');
    }
  }

  async function handlePlanConfig() {
    if (!account) return setStatus('Connect wallet first.');
    try {
      setBusy(true);
      setTxHash('');
      const plan = await planRegisterConfig({
        owner: account,
        partnerFeeRecipient: account,
        partnerLpRecipient: account,
        ownerFeeBps: feeBps,
        totalSupplyTokens: totalSupply,
        graduationTargetEth,
      });
      setPreview(plan);
      setConfirmed(false);
      setQuoteInfo(null);
      setStatus('Config preview ready. Review before signing.');
    } catch (e: any) {
      setStatus(e?.message || 'Failed to build config plan');
    } finally {
      setBusy(false);
    }
  }

  async function handlePlanLaunch() {
    if (!account) return setStatus('Connect wallet first.');
    if (!tokenName.trim() || !tokenSymbol.trim()) {
      return setStatus('Enter token name and symbol.');
    }
    try {
      setBusy(true);
      setTxHash('');
      const plan = await planCreateLaunch({
        creator: account,
        configId,
        name: tokenName,
        symbol: tokenSymbol,
        metadataUri,
        feeBps,
      });
      setPreview(plan);
      setConfirmed(false);
      setQuoteInfo(null);
      setStatus('Launch preview ready. Review before signing.');
    } catch (e: any) {
      setStatus(e?.message || 'Failed to build launch plan');
    } finally {
      setBusy(false);
    }
  }

  async function handlePlanTrade() {
    if (!account) return setStatus('Connect wallet first.');
    if (!curveAddress.trim()) return setStatus('Enter ALC curve address (0x...).');
    try {
      setBusy(true);
      setTxHash('');
      const result = await quoteAndPlanCurveTrade({
        trader: account,
        curveAddress: curveAddress.trim() as Address,
        side: tradeSide,
        amountDecimal: tradeAmount,
        slippageBps: Number(slippageBps || 100),
        feeBps,
      });
      setQuoteInfo({
        quoted: result.quotedOutFormatted,
        minOut: result.minOutFormatted,
      });
      setPreview(result.plan);
      setConfirmed(false);
      setStatus('Trade quote & preview ready. Review before signing.');
    } catch (e: any) {
      setStatus(e?.message || 'Failed to quote trade');
    } finally {
      setBusy(false);
    }
  }

  async function handlePlanMigration() {
    if (!account) return setStatus('Connect wallet first.');
    if (!gradCurveAddress.trim()) return setStatus('Enter ALC curve address (0x...).');
    try {
      setBusy(true);
      setTxHash('');
      const plan = await planCurveMigration({
        caller: account,
        curveAddress: gradCurveAddress.trim() as Address,
        feeBps,
      });
      setPreview(plan);
      setConfirmed(false);
      setQuoteInfo(null);
      setStatus('Graduation migration preview ready.');
    } catch (e: any) {
      setStatus(e?.message || 'Failed to plan migration');
    } finally {
      setBusy(false);
    }
  }

  async function handleExecute() {
    if (!account || !preview || !confirmed) return;
    try {
      setBusy(true);
      setStatus('Simulating & sending transaction to wallet...');
      const res = await executeConfirmedTx(account, preview);
      setTxHash(res.hash);
      setStatus(`Transaction ${res.status}: ${res.hash}`);
      setPreview(null);
      setConfirmed(false);
      const bal = await publicClient.getBalance({ address: account });
      setEthBalance(formatEthBalance(bal));
    } catch (e: any) {
      setStatus(e?.shortMessage || e?.message || 'Transaction failed');
    } finally {
      setBusy(false);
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
    <div style={{ maxWidth: 840, margin: '0 auto', padding: 24 }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 26 }}>{PROJECT_NAME}</h1>
          <div style={{ fontSize: 13, color: '#9ca3af' }}>
            GIWA Sepolia · Chain ID {GIWA_CHAIN_ID} · @ammora-protocol/sdk@{deployment.sdkVersion}
          </div>
        </div>
        <button style={btn} onClick={connectWallet}>
          {account ? `${account.slice(0, 6)}...${account.slice(-4)} (${ethBalance} ETH)` : 'Connect Wallet'}
        </button>
      </header>

      <div style={card}>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>
          Operator Fee Policy {feeSupported ? '✅' : '⚠️ Unsupported preferred fee'}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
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
        <div style={{ fontSize: 12, color: '#6b7280' }}>
          Registry: {deployment.registryAddress} · Factory: {deployment.launchFactoryAddress}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        {(['launch', 'trade', 'graduation', 'config'] as Tab[]).map((t) => (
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

      {tab === 'config' && (
        <div style={card}>
          <h3 style={{ marginTop: 0 }}>Register Launchpad Config (V4)</h3>
          <label>Total Supply (tokens)</label>
          <input style={input} value={totalSupply} onChange={(e) => setTotalSupply(e.target.value)} />
          <label>Graduation Target (WETH)</label>
          <input style={input} value={graduationTargetEth} onChange={(e) => setGraduationTargetEth(e.target.value)} />
          <button style={btn} disabled={busy} onClick={handlePlanConfig}>Preview Register Config</button>
        </div>
      )}

      {tab === 'launch' && (
        <div style={card}>
          <h3 style={{ marginTop: 0 }}>Create Token (ALC Bonding Curve)</h3>
          <label>Config ID</label>
          <input style={input} value={configId} onChange={(e) => setConfigId(e.target.value)} placeholder="0" />
          <label>Token Name</label>
          <input style={input} value={tokenName} onChange={(e) => setTokenName(e.target.value)} placeholder="GIWA Doge" />
          <label>Symbol</label>
          <input style={input} value={tokenSymbol} onChange={(e) => setTokenSymbol(e.target.value)} placeholder="GDOGE" />
          <label>Metadata URI (optional)</label>
          <input style={input} value={metadataUri} onChange={(e) => setMetadataUri(e.target.value)} placeholder="https://..." />
          <button style={btn} disabled={busy} onClick={handlePlanLaunch}>Preview Launch Transaction</button>
        </div>
      )}

      {tab === 'trade' && (
        <div style={card}>
          <h3 style={{ marginTop: 0 }}>Bonding Curve Swap</h3>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            <button onClick={() => setTradeSide('buy')} style={{ ...btn, background: tradeSide === 'buy' ? '#22c55e' : '#374151', color: '#fff' }}>Buy</button>
            <button onClick={() => setTradeSide('sell')} style={{ ...btn, background: tradeSide === 'sell' ? '#ef4444' : '#374151', color: '#fff' }}>Sell</button>
          </div>
          <label>ALC Curve Address</label>
          <input style={input} value={curveAddress} onChange={(e) => setCurveAddress(e.target.value)} placeholder="0x..." />
          <label>Amount ({tradeSide === 'buy' ? 'ETH' : 'Tokens'})</label>
          <input style={input} value={tradeAmount} onChange={(e) => setTradeAmount(e.target.value)} />
          <label>Slippage (bps, 100 = 1%)</label>
          <input style={input} value={slippageBps} onChange={(e) => setSlippageBps(e.target.value)} />
          <button style={btn} disabled={busy} onClick={handlePlanTrade}>Quote & Preview Trade</button>
        </div>
      )}

      {tab === 'graduation' && (
        <div style={card}>
          <h3 style={{ marginTop: 0 }}>Graduation View & Migration</h3>
          <label>ALC Curve Address</label>
          <input style={input} value={gradCurveAddress} onChange={(e) => setGradCurveAddress(e.target.value)} placeholder="0x..." />
          <button style={btn} disabled={busy} onClick={handlePlanMigration}>Preview Migrate</button>
        </div>
      )}

      {preview && (
        <div style={{ ...card, borderColor: '#f59e0b' }}>
          <h4 style={{ marginTop: 0, color: '#fbbf24' }}>Transaction Preview — Review Before Signing</h4>
          <div style={{ fontSize: 14, lineHeight: 1.7 }}>
            <div><b>Title:</b> {preview.title}</div>
            <div><b>Details:</b> {preview.description}</div>
            <div><b>To:</b> <code>{preview.to}</code></div>
            <div><b>Mode:</b> {preview.sourceMode}</div>
            <div><b>Expected Fee:</b> {(preview.expectedFeeBps / 100).toFixed(2)}%</div>
            {quoteInfo && (
              <>
                <div><b>Quoted Out:</b> {quoteInfo.quoted}</div>
                <div><b>Min Out:</b> {quoteInfo.minOut}</div>
              </>
            )}
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: 14 }}>
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            I reviewed the quote, fee policy, and transaction plan.
          </label>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button style={{ ...btn, opacity: confirmed && !busy ? 1 : 0.5 }} disabled={!confirmed || busy} onClick={handleExecute}>
              {busy ? 'Sending...' : 'Confirm & Sign'}
            </button>
            <button onClick={() => setPreview(null)} style={{ ...btn, background: '#374151', color: '#fff' }}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {status && (
        <div style={{ fontSize: 13, color: '#93c5fd', marginTop: 8, wordBreak: 'break-all' }}>{status}</div>
      )}
      {txHash && (
        <div style={{ fontSize: 13, marginTop: 6 }}>
          <a
            href={`${giwaSepolia.blockExplorers.default.url}/tx/${txHash}`}
            target="_blank"
            rel="noreferrer"
            style={{ color: '#22c55e' }}
          >
            View on GIWA Sepolia Explorer ↗
          </a>
        </div>
      )}
    </div>
  );
}
