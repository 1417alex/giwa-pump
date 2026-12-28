import { useEffect, useMemo, useState } from 'react';
import { formatEther, type Address } from 'viem';
import {
  executeConfirmedTx,
  formatErrorDetails,
  formatEthBalance,
  loadPinnedDeployment,
  planConfigTx,
  planGraduationTx,
  planLaunchTx,
  publicClient,
  quoteAndPlanTrade,
  readGraduationView,
  SUPPORTED_FEE_PRESETS,
  switchToGiwaSepolia,
  type DeploymentSummary,
  type MigrationViewData,
  type TxPlan,
} from './ammora/ammoraClient';
import { GIWA_CHAIN_ID, giwaSepolia } from './config/giwaSepolia';

const PROJECT_NAME = import.meta.env.VITE_PROJECT_NAME || 'GIWA PUMP';
const PREFERRED_FEE = Number(import.meta.env.VITE_PREFERRED_OWNER_FEE_PERCENT || 2);

type Tab = 'launch' | 'trade' | 'graduation' | 'config';

export default function App() {
  const [deployment, setDeployment] = useState<DeploymentSummary>({
    sdkVersion: '0.4.4',
    chainId: GIWA_CHAIN_ID,
    rpcUrl: giwaSepolia.rpcUrls.default.http[0],
    registryAddress: '0x0000000000000000000000000000000000000000',
    launchFactoryAddress: '0x0000000000000000000000000000000000000000',
    wethAddress: '0x4200000000000000000000000000000000000006',
    deploymentSourceName: 'Loading...',
    supportedFeePercents: SUPPORTED_FEE_PRESETS,
    configs: [],
  });

  const [tab, setTab] = useState<Tab>('launch');
  const [account, setAccount] = useState<Address | null>(null);
  const [ethBalance, setEthBalance] = useState('');
  const [selectedFee, setSelectedFee] = useState<number>(
    SUPPORTED_FEE_PRESETS.includes(PREFERRED_FEE) ? PREFERRED_FEE : SUPPORTED_FEE_PRESETS[0]
  );

  // Config
  const [totalSupply, setTotalSupply] = useState('1000000000');
  const [graduationTargetEth, setGraduationTargetEth] = useState('2');

  // Launch
  const [configId, setConfigId] = useState('0');
  const [tokenName, setTokenName] = useState('');
  const [tokenSymbol, setTokenSymbol] = useState('');
  const [metadataUri, setMetadataUri] = useState('');

  // Trade
  const [tradeSide, setTradeSide] = useState<'buy' | 'sell'>('buy');
  const [curveAddress, setCurveAddress] = useState('');
  const [tradeAmount, setTradeAmount] = useState('0.01');
  const [slippageBps, setSlippageBps] = useState('100');
  const [quoteInfo, setQuoteInfo] = useState<{ quoted: string; minOut: string } | null>(null);

  // Graduation
  const [gradCurveAddress, setGradCurveAddress] = useState('');
  const [gradView, setGradView] = useState<MigrationViewData | null>(null);

  // Preview & Debug
  const [preview, setPreview] = useState<TxPlan | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [skipSimulation, setSkipSimulation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [txHash, setTxHash] = useState('');

  useEffect(() => {
    loadPinnedDeployment()
      .then((dep) => {
        setDeployment(dep);
        if (!dep.supportedFeePercents.includes(selectedFee)) {
          setSelectedFee(dep.supportedFeePercents[0] ?? 1.5);
        }
        if (dep.configs.length > 0) {
          setConfigId(dep.configs[0].id);
        }
      })
      .catch((e) => setStatus(formatErrorDetails(e)));
  }, []);

  const preferredSupported = useMemo(
    () => deployment.supportedFeePercents.includes(PREFERRED_FEE),
    [deployment.supportedFeePercents]
  );
  const feeBps = Math.round(selectedFee * 100);

  async function connectWallet() {
    const eth = (window as unknown as { ethereum?: any }).ethereum;
    if (!eth) return setStatus('Wallet provider not found.');
    try {
      setBusy(true);
      await switchToGiwaSepolia();
      const [addr] = (await eth.request({ method: 'eth_requestAccounts' })) as Address[];
      setAccount(addr);
      const bal = await publicClient.getBalance({ address: addr });
      setEthBalance(formatEthBalance(bal));
      setStatus(`Connected: ${addr}`);
    } catch (e: any) {
      setStatus(formatErrorDetails(e));
    } finally {
      setBusy(false);
    }
  }

  async function handlePreview(fn: () => Promise<TxPlan>, clearQuote = true) {
    if (!account) return setStatus('Connect wallet first.');
    try {
      setBusy(true);
      setTxHash('');
      if (clearQuote) setQuoteInfo(null);
      const plan = await fn();
      setPreview(plan);
      setConfirmed(false);
      setStatus('Transaction plan ready.');
    } catch (e: any) {
      setStatus(formatErrorDetails(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleTradePreview() {
    if (!account) return setStatus('Connect wallet first.');
    if (!curveAddress.trim()) return setStatus('Enter ALC curve address.');
    try {
      setBusy(true);
      setTxHash('');
      const res = await quoteAndPlanTrade({
        trader: account,
        curveAddress: curveAddress.trim() as Address,
        side: tradeSide,
        amountDecimal: tradeAmount,
        slippageBps: Number(slippageBps || 100),
        feeBps,
      });
      setQuoteInfo({ quoted: res.quotedOut, minOut: res.minOut });
      setPreview(res.plan);
      setConfirmed(false);
      setStatus('Quote & plan ready.');
    } catch (e: any) {
      setStatus(formatErrorDetails(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadGraduation() {
    if (!gradCurveAddress.trim()) return setStatus('Enter ALC curve address.');
    try {
      setBusy(true);
      const data = await readGraduationView(gradCurveAddress.trim() as Address);
      setGradView(data);
      setStatus('Graduation state loaded.');
    } catch (e: any) {
      setStatus(formatErrorDetails(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleExecute() {
    if (!account || !preview || !confirmed) return;
    try {
      setBusy(true);
      setStatus(skipSimulation ? 'Sending tx (simulation skipped)...' : 'Simulating & sending tx...');
      const res = await executeConfirmedTx(account, preview, { skipSimulation });
      setTxHash(res.hash);
      setStatus(`Transaction ${res.status}: ${res.hash}`);
      setPreview(null);
      setConfirmed(false);
      const bal = await publicClient.getBalance({ address: account });
      setEthBalance(formatEthBalance(bal));
    } catch (e: any) {
      setStatus(formatErrorDetails(e));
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
    <div style={{ maxWidth: 880, margin: '0 auto', padding: 24 }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 26 }}>{PROJECT_NAME}</h1>
          <div style={{ fontSize: 13, color: '#9ca3af' }}>
            GIWA Sepolia · Chain {GIWA_CHAIN_ID} · @ammora-protocol/sdk@{deployment.sdkVersion} · {deployment.deploymentSourceName}
          </div>
        </div>
        <button style={btn} onClick={connectWallet} disabled={busy}>
          {account ? `${account.slice(0, 6)}...${account.slice(-4)} (${ethBalance} ETH)` : 'Connect Wallet'}
        </button>
      </header>

      <div style={card}>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>
          Operator Fee Policy {preferredSupported ? '✅' : `⚠️ Preferred ${PREFERRED_FEE}% unsupported`}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
          {deployment.supportedFeePercents.map((f) => (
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
        <div style={{ fontSize: 12, color: '#9ca3af' }}>
          Registry: {deployment.registryAddress} · Factory: {deployment.launchFactoryAddress}
        </div>
        <div style={{ fontSize: 12, color: '#6b7280', marginTop: 4 }}>
          SDK Configs: {deployment.configs.length ? deployment.configs.map((c) => c.label).join(', ') : 'none returned'}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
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

      {tab === 'launch' && (
        <div style={card}>
          <h3 style={{ marginTop: 0 }}>Create Token (ALC Bonding Curve)</h3>
          <label>Config ID</label>
          <input style={input} value={configId} onChange={(e) => setConfigId(e.target.value)} />
          <label>Token Name</label>
          <input style={input} value={tokenName} onChange={(e) => setTokenName(e.target.value)} placeholder="GIWA PUMP" />
          <label>Symbol</label>
          <input style={input} value={tokenSymbol} onChange={(e) => setTokenSymbol(e.target.value)} placeholder="GPUMP" />
          <label>Metadata URI</label>
          <input style={input} value={metadataUri} onChange={(e) => setMetadataUri(e.target.value)} placeholder="https://..." />
          <button
            style={btn}
            disabled={busy}
            onClick={() =>
              handlePreview(() =>
                planLaunchTx({
                  creator: account!,
                  configId,
                  name: tokenName,
                  symbol: tokenSymbol,
                  metadataUri,
                  feeBps,
                  deployment,
                })
              )
            }
          >
            Preview Launch
          </button>
        </div>
      )}

      {tab === 'trade' && (
        <div style={card}>
          <h3 style={{ marginTop: 0 }}>Bonding Curve Trade</h3>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            <button onClick={() => setTradeSide('buy')} style={{ ...btn, background: tradeSide === 'buy' ? '#22c55e' : '#374151', color: '#fff' }}>Buy</button>
            <button onClick={() => setTradeSide('sell')} style={{ ...btn, background: tradeSide === 'sell' ? '#ef4444' : '#374151', color: '#fff' }}>Sell</button>
          </div>
          <label>ALC Curve Address</label>
          <input style={input} value={curveAddress} onChange={(e) => setCurveAddress(e.target.value)} placeholder="0x..." />
          <label>Amount ({tradeSide === 'buy' ? 'ETH' : 'Tokens'})</label>
          <input style={input} value={tradeAmount} onChange={(e) => setTradeAmount(e.target.value)} />
          <label>Slippage (bps)</label>
          <input style={input} value={slippageBps} onChange={(e) => setSlippageBps(e.target.value)} />
          <button style={btn} disabled={busy} onClick={handleTradePreview}>Quote & Preview Trade</button>
        </div>
      )}

      {tab === 'graduation' && (
        <div style={card}>
          <h3 style={{ marginTop: 0 }}>Graduation View</h3>
          <label>ALC Curve Address</label>
          <input style={input} value={gradCurveAddress} onChange={(e) => setGradCurveAddress(e.target.value)} placeholder="0x..." />
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={{ ...btn, background: '#374151', color: '#fff' }} disabled={busy} onClick={handleLoadGraduation}>
              Check Progress
            </button>
            <button
              style={btn}
              disabled={busy}
              onClick={() =>
                handlePreview(() =>
                  planGraduationTx({ caller: account!, curveAddress: gradCurveAddress.trim() as Address, feeBps })
                )
              }
            >
              Preview Migrate
            </button>
          </div>
          {gradView && (
            <pre style={{ marginTop: 12, background: '#0b0f17', padding: 12, borderRadius: 8, overflowX: 'auto', fontSize: 12 }}>
              Progress: {gradView.progressText}{'\n'}Preflight: {gradView.preflightText}
            </pre>
          )}
        </div>
      )}

      {tab === 'config' && (
        <div style={card}>
          <h3 style={{ marginTop: 0 }}>Register Launch Config</h3>
          <label>Total Supply</label>
          <input style={input} value={totalSupply} onChange={(e) => setTotalSupply(e.target.value)} />
          <label>Graduation Target (WETH)</label>
          <input style={input} value={graduationTargetEth} onChange={(e) => setGraduationTargetEth(e.target.value)} />
          <button
            style={btn}
            disabled={busy}
            onClick={() =>
              handlePreview(() =>
                planConfigTx({
                  owner: account!,
                  feeBps,
                  totalSupplyTokens: totalSupply,
                  graduationTargetEth,
                  deployment,
                })
              )
            }
          >
            Preview Config
          </button>
        </div>
      )}

      {preview && (
        <div style={{ ...card, borderColor: '#f59e0b' }}>
          <h4 style={{ marginTop: 0, color: '#fbbf24' }}>Transaction Preview</h4>
          <div style={{ fontSize: 14, lineHeight: 1.7 }}>
            <div><b>Action:</b> {preview.title}</div>
            <div><b>Details:</b> {preview.description}</div>
            <div><b>To:</b> <code>{preview.to}</code></div>
            <div><b>Value:</b> <code>{formatEther(preview.value)} ETH</code> ({preview.value.toString()} wei)</div>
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
            I confirm the quote, fee policy, and transaction plan.
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, fontSize: 13, color: '#fbbf24' }}>
            <input type="checkbox" checked={skipSimulation} onChange={(e) => setSkipSimulation(e.target.checked)} />
            Debug: skip eth_call simulation before wallet prompt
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
        <pre style={{ fontSize: 12, color: '#93c5fd', background: '#0b0f17', padding: 12, borderRadius: 8, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
          {status}
        </pre>
      )}
      {txHash && (
        <div style={{ marginTop: 6 }}>
          <a href={`${giwaSepolia.blockExplorers.default.url}/tx/${txHash}`} target="_blank" rel="noreferrer" style={{ color: '#22c55e' }}>
            View on GIWA Sepolia Explorer ↗
          </a>
        </div>
      )}
    </div>
  );
}
