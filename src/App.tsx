import { useEffect, useMemo, useState } from 'react';
import { formatEther, type Address } from 'viem';
import {
  executeConfirmedTx,
  formatErrorDetails,
  formatEthBalance,
  loadPinnedDeployment,
  planEasyTokenLaunch,
  planGraduationTx,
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

type Tab = 'launch' | 'trade' | 'graduation';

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

  // Простая форма создания токена
  const [tokenName, setTokenName] = useState('');
  const [tokenSymbol, setTokenSymbol] = useState('');
  const [metadataUri, setMetadataUri] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [configId, setConfigId] = useState('0');
  const [totalSupply, setTotalSupply] = useState('1000000000');
  const [graduationTargetEth, setGraduationTargetEth] = useState('2');
  const [manualFeeEth, setManualFeeEth] = useState('');

  // Торговля
  const [tradeSide, setTradeSide] = useState<'buy' | 'sell'>('buy');
  const [curveAddress, setCurveAddress] = useState('');
  const [tradeAmount, setTradeAmount] = useState('0.01');
  const [slippageBps, setSlippageBps] = useState('100');
  const [quoteInfo, setQuoteInfo] = useState<{ quoted: string; minOut: string } | null>(null);

  // Миграция
  const [gradCurveAddress, setGradCurveAddress] = useState('');
  const [gradView, setGradView] = useState<MigrationViewData | null>(null);

  // Подтверждение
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

  async function handleCreateTokenPreview() {
    if (!account) return setStatus('Сначала подключите кошелёк.');
    if (!tokenName.trim() || !tokenSymbol.trim()) {
      return setStatus('Укажите название и тикер токена.');
    }
    try {
      setBusy(true);
      setTxHash('');
      setQuoteInfo(null);
      const plan = await planEasyTokenLaunch({
        creator: account,
        name: tokenName,
        symbol: tokenSymbol,
        metadataUri,
        feeBps,
        totalSupplyTokens: totalSupply,
        graduationTargetEth,
        manualFeeEth,
        preferredConfigId: configId,
        deployment,
      });
      setPreview(plan);
      setConfirmed(false);
      setStatus('План запуска готов. Подтвердите транзакцию в кошельке.');
    } catch (e: any) {
      setStatus(formatErrorDetails(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleTradePreview() {
    if (!account) return setStatus('Сначала подключите кошелёк.');
    if (!curveAddress.trim()) return setStatus('Укажите адрес кривой (0x...).');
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
      setStatus('Котировка готова.');
    } catch (e: any) {
      setStatus(formatErrorDetails(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadGraduation() {
    if (!gradCurveAddress.trim()) return setStatus('Укажите адрес кривой (0x...).');
    try {
      setBusy(true);
      const data = await readGraduationView(gradCurveAddress.trim() as Address);
      setGradView(data);
      setStatus('Состояние миграции загружено.');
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
      setStatus(skipSimulation ? 'Отправка без симуляции...' : 'Проверка и отправка транзакции...');
      const res = await executeConfirmedTx(account, preview, { skipSimulation });
      setTxHash(res.hash);
      setStatus(`Транзакция ${res.status}: ${res.hash}`);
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
    <div style={{ maxWidth: 860, margin: '0 auto', padding: 24 }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 26 }}>{PROJECT_NAME}</h1>
          <div style={{ fontSize: 13, color: '#9ca3af' }}>
            GIWA Sepolia · Chain {GIWA_CHAIN_ID} · Instant Token Launchpad
          </div>
        </div>
        <button style={btn} onClick={connectWallet} disabled={busy}>
          {account ? `${account.slice(0, 6)}...${account.slice(-4)} (${ethBalance} ETH)` : 'Connect Wallet'}
        </button>
      </header>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {(
          [
            ['launch', 'Create Token'],
            ['trade', 'Buy / Sell'],
            ['graduation', 'Graduation'],
          ] as Array<[Tab, string]>
        ).map(([t, label]) => (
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
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'launch' && (
        <div style={card}>
          <h3 style={{ marginTop: 0 }}>Создать свой токен за пару кликов</h3>
          <label>Название токена</label>
          <input style={input} value={tokenName} onChange={(e) => setTokenName(e.target.value)} placeholder="GIWA Cat" />
          <label>Тикер (Symbol)</label>
          <input style={input} value={tokenSymbol} onChange={(e) => setTokenSymbol(e.target.value)} placeholder="GCAT" />
          <label>Ссылка на метаданные / картинку (опционально)</label>
          <input style={input} value={metadataUri} onChange={(e) => setMetadataUri(e.target.value)} placeholder="https://..." />

          <div style={{ marginBottom: 12 }}>
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              style={{ background: 'transparent', border: 'none', color: '#9ca3af', cursor: 'pointer', padding: 0, fontSize: 13 }}
            >
              {showAdvanced ? '▾ Скрыть настройки' : '▸ Настройки комиссии и лимитов'}
            </button>
          </div>

          {showAdvanced && (
            <div style={{ background: '#0b0f17', padding: 14, borderRadius: 8, marginBottom: 14 }}>
              <div style={{ fontSize: 13, marginBottom: 8 }}>
                Комиссия {preferredSupported ? '✅' : `⚠️ Предпочтительная ${PREFERRED_FEE}% недоступна`}
              </div>
              <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                {deployment.supportedFeePercents.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setSelectedFee(f)}
                    style={{
                      padding: '6px 12px',
                      borderRadius: 8,
                      border: selectedFee === f ? '1px solid #22c55e' : '1px solid #374151',
                      background: selectedFee === f ? '#052e16' : '#111827',
                      color: '#fff',
                      cursor: 'pointer',
                    }}
                  >
                    {f}%
                  </button>
                ))}
              </div>
              <label>Pool Creation Fee (ETH, если SDK вернул 0)</label>
              <input
                style={input}
                value={manualFeeEth}
                onChange={(e) => setManualFeeEth(e.target.value)}
                placeholder="например 0.001"
              />
              <label>Config ID (автоподбор при пустом/0)</label>
              <input style={input} value={configId} onChange={(e) => setConfigId(e.target.value)} />
              <label>Total Supply</label>
              <input style={input} value={totalSupply} onChange={(e) => setTotalSupply(e.target.value)} />
              <label>Graduation Target (WETH)</label>
              <input style={input} value={graduationTargetEth} onChange={(e) => setGraduationTargetEth(e.target.value)} />
            </div>
          )}

          <button style={btn} disabled={busy} onClick={handleCreateTokenPreview}>
            Создать токен
          </button>
        </div>
      )}

      {tab === 'trade' && (
        <div style={card}>
          <h3 style={{ marginTop: 0 }}>Покупка / продажа на кривой</h3>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            <button onClick={() => setTradeSide('buy')} style={{ ...btn, background: tradeSide === 'buy' ? '#22c55e' : '#374151', color: '#fff' }}>Buy</button>
            <button onClick={() => setTradeSide('sell')} style={{ ...btn, background: tradeSide === 'sell' ? '#ef4444' : '#374151', color: '#fff' }}>Sell</button>
          </div>
          <label>Адрес кривой</label>
          <input style={input} value={curveAddress} onChange={(e) => setCurveAddress(e.target.value)} placeholder="0x..." />
          <label>Сумма ({tradeSide === 'buy' ? 'ETH' : 'Tokens'})</label>
          <input style={input} value={tradeAmount} onChange={(e) => setTradeAmount(e.target.value)} />
          <label>Slippage (bps)</label>
          <input style={input} value={slippageBps} onChange={(e) => setSlippageBps(e.target.value)} />
          <button style={btn} disabled={busy} onClick={handleTradePreview}>Рассчитать сделку</button>
        </div>
      )}

      {tab === 'graduation' && (
        <div style={card}>
          <h3 style={{ marginTop: 0 }}>Миграция в пул</h3>
          <label>Адрес кривой</label>
          <input style={input} value={gradCurveAddress} onChange={(e) => setGradCurveAddress(e.target.value)} placeholder="0x..." />
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={{ ...btn, background: '#374151', color: '#fff' }} disabled={busy} onClick={handleLoadGraduation}>
              Проверить прогресс
            </button>
            <button
              style={btn}
              disabled={busy}
              onClick={async () => {
                if (!account) return setStatus('Сначала подключите кошелёк.');
                if (!gradCurveAddress.trim()) return setStatus('Укажите адрес кривой.');
                try {
                  setBusy(true);
                  const plan = await planGraduationTx({
                    caller: account,
                    curveAddress: gradCurveAddress.trim() as Address,
                    feeBps,
                  });
                  setPreview(plan);
                  setConfirmed(false);
                } catch (e: any) {
                  setStatus(formatErrorDetails(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Мигрировать
            </button>
          </div>
          {gradView && (
            <pre style={{ marginTop: 12, background: '#0b0f17', padding: 12, borderRadius: 8, overflowX: 'auto', fontSize: 12 }}>
              Progress: {gradView.progressText}{'\n'}Preflight: {gradView.preflightText}
            </pre>
          )}
        </div>
      )}

      {preview && (
        <div style={{ ...card, borderColor: '#f59e0b' }}>
          <h4 style={{ marginTop: 0, color: '#fbbf24' }}>Подтверждение транзакции</h4>
          <div style={{ fontSize: 14, lineHeight: 1.7 }}>
            <div><b>Действие:</b> {preview.title}</div>
            <div><b>Детали:</b> {preview.description}</div>
            <div><b>Контракт:</b> <code>{preview.to}</code></div>
            <div><b>Сумма ETH:</b> <code>{formatEther(preview.value)} ETH</code></div>
            <div><b>Источник fee:</b> <code>{preview.feeSource}</code></div>
            {quoteInfo && (
              <>
                <div><b>Ожидаемый выход:</b> {quoteInfo.quoted}</div>
                <div><b>Минимум:</b> {quoteInfo.minOut}</div>
              </>
            )}
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: 14 }}>
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            Подтверждаю параметры и комиссию
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, fontSize: 12, color: '#fbbf24' }}>
            <input type="checkbox" checked={skipSimulation} onChange={(e) => setSkipSimulation(e.target.checked)} />
            Тест: пропустить симуляцию перед кошельком
          </label>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button style={{ ...btn, opacity: confirmed && !busy ? 1 : 0.5 }} disabled={!confirmed || busy} onClick={handleExecute}>
              {busy ? 'Отправка...' : 'Подписать в кошельке'}
            </button>
            <button onClick={() => setPreview(null)} style={{ ...btn, background: '#374151', color: '#fff' }}>
              Отмена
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
            Открыть транзакцию в Explorer ↗
          </a>
        </div>
      )}
    </div>
  );
}
