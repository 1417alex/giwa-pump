import {
  createPublicClient,
  createWalletClient,
  custom,
  formatEther,
  formatUnits,
  http,
  parseEther,
  parseUnits,
  type Address,
  type Hash,
  type Hex,
} from 'viem';
import * as AmmoraSDK from '@ammora-protocol/sdk';
import {
  GIWA_CHAIN_ID,
  GIWA_RPC_URL,
  giwaSepolia,
} from '../config/giwaSepolia';

export const LAUNCH_TOKEN_DECIMALS = 9;
export const QUOTE_WETH_DECIMALS = 18;
export const SUPPORTED_FEE_PRESETS = [1, 1.5, 2];

export interface TxPlan {
  title: string;
  description: string;
  to: Address;
  data: Hex;
  value: bigint;
  expectedFeeBps: number;
  sourceMode: 'sdk-plan' | 'sdk-build' | 'fallback';
  feeSource: string;
}

export interface DeploymentSummary {
  sdkVersion: string;
  chainId: number;
  rpcUrl: string;
  registryAddress: Address;
  launchFactoryAddress: Address;
  wethAddress: Address;
  deploymentSourceName: string;
  supportedFeePercents: number[];
  configs: Array<{ id: string; label: string; feeBps?: number }>;
}

export interface MigrationViewData {
  progressText: string;
  preflightText: string;
  raw: Record<string, unknown>;
}

const ZERO_ADDRESS =
  '0x0000000000000000000000000000000000000000' as Address;
const DEFAULT_WETH =
  '0x4200000000000000000000000000000000000006' as Address;

const sdkAny = AmmoraSDK as Record<string, any>;

export const publicClient = createPublicClient({
  chain: giwaSepolia,
  transport: http(GIWA_RPC_URL),
});

export function getWalletClient() {
  const eth = (window as unknown as { ethereum?: any }).ethereum;
  if (!eth) {
    throw new Error('EVM wallet not found. Please install MetaMask or Rabby.');
  }
  return createWalletClient({
    chain: giwaSepolia,
    transport: custom(eth),
  });
}

export function formatErrorDetails(err: any): string {
  if (!err) return 'Unknown error';
  const parts: string[] = [];
  if (err.shortMessage) parts.push(err.shortMessage);
  if (err.message && err.message !== err.shortMessage) parts.push(err.message);
  if (err.details) parts.push(`details: ${err.details}`);
  if (Array.isArray(err.metaMessages) && err.metaMessages.length) {
    parts.push(`meta: ${err.metaMessages.join(' | ')}`);
  }
  const cause = err.cause;
  if (cause) {
    if (cause.reason) parts.push(`reason: ${cause.reason}`);
    if (cause.data) {
      parts.push(
        `cause.data: ${
          typeof cause.data === 'string' ? cause.data : JSON.stringify(cause.data)
        }`
      );
    }
    if (cause.message && !parts.some((p) => p.includes(cause.message))) {
      parts.push(`cause: ${cause.message}`);
    }
  }
  if (err.data && !parts.some((p) => p.includes(String(err.data)))) {
    parts.push(
      `data: ${typeof err.data === 'string' ? err.data : JSON.stringify(err.data)}`
    );
  }
  return parts.join(' · ');
}

export async function switchToGiwaSepolia(): Promise<void> {
  const eth = (window as unknown as { ethereum?: any }).ethereum;
  if (!eth) throw new Error('EVM wallet not found.');
  const hexChainId = `0x${GIWA_CHAIN_ID.toString(16)}`;
  try {
    await eth.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: hexChainId }],
    });
  } catch (err: any) {
    if (err?.code === 4902) {
      await eth.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: hexChainId,
            chainName: giwaSepolia.name,
            nativeCurrency: giwaSepolia.nativeCurrency,
            rpcUrls: [GIWA_RPC_URL],
            blockExplorerUrls: [giwaSepolia.blockExplorers.default.url],
          },
        ],
      });
    } else {
      throw err;
    }
  }
}

function toSafeAddress(val: unknown): Address | null {
  if (typeof val === 'string' && /^0x[a-fA-F0-9]{40}$/.test(val.trim())) {
    const addr = val.trim() as Address;
    return addr.toLowerCase() === ZERO_ADDRESS.toLowerCase() ? null : addr;
  }
  return null;
}

function toSafeHex(val: unknown): Hex | null {
  if (typeof val === 'string' && /^0x[a-fA-F0-9]*$/.test(val.trim())) {
    return val.trim() as Hex;
  }
  return null;
}

function toSafeBigInt(val: unknown, fallback = 0n): bigint {
  if (typeof val === 'bigint') return val;
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
    return BigInt(Math.trunc(val));
  }
  if (typeof val === 'string' && val.trim() !== '') {
    try {
      return BigInt(val.trim());
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function extractFeeValue(built: any, txObj: any): { value: bigint; source: string } | null {
  const candidates: Array<[string, unknown]> = [
    ['tx.value', txObj?.value],
    ['built.value', built?.value],
    ['built.poolCreationFee', built?.poolCreationFee],
    ['built.poolCreationFeeWei', built?.poolCreationFeeWei],
    ['built.creationFee', built?.creationFee],
    ['built.creationFeeWei', built?.creationFeeWei],
    ['built.requiredValue', built?.requiredValue],
    ['built.feeWei', built?.feeWei],
    ['built.plan.value', built?.plan?.value],
    ['built.plan.poolCreationFee', built?.plan?.poolCreationFee],
  ];
  for (const [source, c] of candidates) {
    if (c !== undefined && c !== null && c !== '') {
      const parsed = toSafeBigInt(c, -1n);
      if (parsed >= 0n) return { value: parsed, source };
    }
  }
  return null;
}

function extractTxFields(
  built: any,
  fallbackTo: Address,
  fallbackValue = 0n,
  fallbackSource = 'none'
): { to: Address; data: Hex; value: bigint; feeSource: string } | null {
  const txObj =
    built?.tx ?? built?.transaction ?? built?.request ?? built?.plan ?? built ?? {};
  const data = toSafeHex(
    txObj?.data ?? built?.data ?? txObj?.calldata ?? built?.calldata
  );
  if (!data) return null;
  const to =
    toSafeAddress(
      txObj?.to ?? built?.to ?? txObj?.target ?? txObj?.contractAddress
    ) || fallbackTo;
  const fee = extractFeeValue(built, txObj);
  return {
    to,
    data,
    value: fee ? fee.value : fallbackValue,
    feeSource: fee ? fee.source : fallbackSource,
  };
}

function findAddressDeep(
  obj: unknown,
  patterns: RegExp[],
  depth = 0
): Address | null {
  if (!obj || typeof obj !== 'object' || depth > 4) return null;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (patterns.some((p) => p.test(k))) {
      const addr = toSafeAddress(v);
      if (addr) return addr;
    }
    if (v && typeof v === 'object') {
      const nested = findAddressDeep(v, patterns, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}

export async function loadPinnedDeployment(): Promise<DeploymentSummary> {
  let catalogObj: any =
    sdkAny.giwaSepoliaAutoRouteCatalog ||
    sdkAny.giwaSepoliaAutoRouteDeploymentCatalog ||
    sdkAny.giwaSepoliaAutoRouteDeployment ||
    sdkAny.ammoraDeployments ||
    null;

  if (typeof sdkAny.getAmmoraDeployment === 'function') {
    try {
      const dep = await sdkAny.getAmmoraDeployment(GIWA_CHAIN_ID);
      if (dep) catalogObj = { ...(catalogObj || {}), ...dep };
    } catch {
      // ignore
    }
  }

  if (typeof sdkAny.getDeploymentFromCatalog === 'function' && catalogObj) {
    try {
      const fromCat = sdkAny.getDeploymentFromCatalog(
        catalogObj,
        GIWA_CHAIN_ID
      );
      if (fromCat) catalogObj = { ...catalogObj, ...fromCat };
    } catch {
      // ignore
    }
  }

  const registryAddress =
    toSafeAddress(import.meta.env.VITE_GIWA_REGISTRY_ADDRESS) ||
    findAddressDeep(catalogObj, [/registry/i, /configRegistry/i]) ||
    ZERO_ADDRESS;

  const launchFactoryAddress =
    toSafeAddress(import.meta.env.VITE_GIWA_LAUNCH_FACTORY_ADDRESS) ||
    findAddressDeep(catalogObj, [/launchFactory/i, /factory/i]) ||
    ZERO_ADDRESS;

  const wethAddress =
    findAddressDeep(catalogObj, [/weth/i, /wrappedNative/i]) ||
    toSafeAddress(sdkAny.TAMM_GIWA_SEPOLIA_WETH) ||
    DEFAULT_WETH;

  const configs: Array<{ id: string; label: string; feeBps?: number }> = [];
  if (
    typeof sdkAny.ALCClient === 'function' &&
    registryAddress !== ZERO_ADDRESS
  ) {
    try {
      const alc = new sdkAny.ALCClient({
        publicClient,
        chainId: GIWA_CHAIN_ID,
        registryAddress,
        factoryAddress: launchFactoryAddress,
      });
      if (typeof alc.listConfigs === 'function') {
        const list = await alc.listConfigs();
        if (Array.isArray(list)) {
          list.forEach((item: any, idx: number) => {
            const id = String(item?.id ?? item?.configId ?? idx);
            const feeBps =
              typeof item?.ownerFeeBps === 'number'
                ? item.ownerFeeBps
                : typeof item?.partnerFeeBps === 'number'
                ? item.partnerFeeBps
                : undefined;
            configs.push({
              id,
              label: `Config #${id}${
                feeBps !== undefined ? ` (${(feeBps / 100).toFixed(2)}%)` : ''
              }`,
              feeBps,
            });
          });
        }
      }
    } catch {
      // optional read
    }
  }

  const feeSet = new Set<number>(SUPPORTED_FEE_PRESETS);
  configs.forEach((c) => {
    if (typeof c.feeBps === 'number' && c.feeBps > 0) {
      feeSet.add(Number((c.feeBps / 100).toFixed(2)));
    }
  });

  return {
    sdkVersion: '0.4.4',
    chainId: GIWA_CHAIN_ID,
    rpcUrl: GIWA_RPC_URL,
    registryAddress,
    launchFactoryAddress,
    wethAddress,
    deploymentSourceName: catalogObj
      ? 'Pinned SDK Catalog (GIWA Sepolia)'
      : 'Env/Fallback',
    supportedFeePercents: Array.from(feeSet).sort((a, b) => a - b),
    configs,
  };
}

async function resolvePoolCreationFeeWei(
  alc: any,
  parsedConfigId: bigint,
  creator: Address,
  manualFeeEth: string
): Promise<{ value: bigint; source: string; warning?: string }> {
  const manualTrimmed = manualFeeEth.trim();
  if (manualTrimmed !== '') {
    const manualWei = parseEther(manualTrimmed);
    return { value: manualWei, source: 'manual-override' };
  }

  const errors: string[] = [];
  if (typeof alc?.getLaunchConfigPreflight === 'function') {
    try {
      const pre = await alc.getLaunchConfigPreflight({
        configId: parsedConfigId,
        creator,
      });
      const fee = extractFeeValue(pre, pre);
      if (fee && fee.value > 0n) {
        return { value: fee.value, source: `preflight.${fee.source}` };
      }
    } catch (e: any) {
      errors.push(`preflight: ${e?.shortMessage || e?.message || 'err'}`);
    }
  }

  if (typeof alc?.getConfig === 'function') {
    try {
      const cfg = await alc.getConfig(parsedConfigId);
      const fee = extractFeeValue(cfg, cfg);
      if (fee && fee.value > 0n) {
        return { value: fee.value, source: `config.${fee.source}` };
      }
    } catch (e: any) {
      errors.push(`getConfig: ${e?.shortMessage || e?.message || 'err'}`);
    }
  }

  return {
    value: 0n,
    source: 'sdk-returned-0',
    warning:
      errors.length > 0
        ? `Fee preflight failed (${errors.join('; ')}). Set Pool Creation Fee (ETH) manually.`
        : 'SDK preflight returned 0 ETH. Set Pool Creation Fee (ETH) manually if factory requires a fee.',
  };
}

export async function planEasyTokenLaunch(params: {
  creator: Address;
  name: string;
  symbol: string;
  metadataUri: string;
  feeBps: number;
  totalSupplyTokens: string;
  graduationTargetEth: string;
  manualFeeEth: string;
  preferredConfigId?: string;
  deployment: DeploymentSummary;
}): Promise<TxPlan> {
  const cleanName = params.name.trim();
  const cleanSymbol = params.symbol.trim().toUpperCase();
  const cleanUri =
    params.metadataUri.trim() ||
    `https://ammora.org/metadata/${cleanSymbol.toLowerCase()}.json`;

  const totalSupplyRaw = parseUnits(
    params.totalSupplyTokens || '1000000000',
    LAUNCH_TOKEN_DECIMALS
  );
  const graduationTargetRaw = parseUnits(
    params.graduationTargetEth || '2',
    QUOTE_WETH_DECIMALS
  );

  const alc =
    typeof sdkAny.ALCClient === 'function'
      ? new sdkAny.ALCClient({
          publicClient,
          chainId: GIWA_CHAIN_ID,
          registryAddress: params.deployment.registryAddress,
          factoryAddress: params.deployment.launchFactoryAddress,
        })
      : null;

  const candidateConfigIds = Array.from(
    new Set(
      [
        params.preferredConfigId?.trim(),
        params.deployment.configs[0]?.id,
        '0',
      ].filter((v): v is string => Boolean(v && /^\d+$/.test(v)))
    )
  );
  const parsedConfigId = BigInt(candidateConfigIds[0] || '0');

  const feeInfo = alc
    ? await resolvePoolCreationFeeWei(
        alc,
        parsedConfigId,
        params.creator,
        params.manualFeeEth
      )
    : {
        value: params.manualFeeEth.trim() ? parseEther(params.manualFeeEth.trim()) : 0n,
        source: 'manual-override',
      };

  const combinedPayload = {
    publicClient,
    chainId: GIWA_CHAIN_ID,
    registry: params.deployment.registryAddress,
    configRegistry: params.deployment.registryAddress,
    factory: params.deployment.launchFactoryAddress,
    owner: params.creator,
    creator: params.creator,
    partnerFeeRecipient: params.creator,
    partnerLpRecipient: params.creator,
    partnerFeeBps: params.feeBps,
    ownerFeeBps: params.feeBps,
    tokenDecimals: LAUNCH_TOKEN_DECIMALS,
    decimals: LAUNCH_TOKEN_DECIMALS,
    dbcTokenDecimals: LAUNCH_TOKEN_DECIMALS,
    totalSupply: totalSupplyRaw,
    graduationTarget: graduationTargetRaw,
    poolCreationFee: feeInfo.value,
    value: feeInfo.value,
    name: cleanName,
    symbol: cleanSymbol,
    metadataURI: cleanUri,
    metadataUri: cleanUri,
  };

  if (alc && typeof alc.planRegisterConfigAndLaunch === 'function') {
    try {
      const built = await alc.planRegisterConfigAndLaunch(combinedPayload);
      const extracted = extractTxFields(
        built,
        params.deployment.launchFactoryAddress,
        feeInfo.value,
        feeInfo.source
      );
      if (extracted) {
        return {
          title: `Create ${cleanName} (${cleanSymbol})`,
          description: `Auto Config + Launch · Fee ${formatEther(extracted.value)} ETH (${extracted.feeSource})`,
          ...extracted,
          expectedFeeBps: params.feeBps,
          sourceMode: 'sdk-plan',
        };
      }
    } catch {
      // fallback below
    }
  }

  const launchPayload = {
    publicClient,
    chainId: GIWA_CHAIN_ID,
    creator: params.creator,
    configId: parsedConfigId,
    name: cleanName,
    symbol: cleanSymbol,
    metadataURI: cleanUri,
    metadataUri: cleanUri,
    tokenDecimals: LAUNCH_TOKEN_DECIMALS,
    decimals: LAUNCH_TOKEN_DECIMALS,
    dbcTokenDecimals: LAUNCH_TOKEN_DECIMALS,
    poolCreationFee: feeInfo.value,
    value: feeInfo.value,
    launch: {
      name: cleanName,
      symbol: cleanSymbol,
      metadataURI: cleanUri,
      tokenDecimals: LAUNCH_TOKEN_DECIMALS,
      decimals: LAUNCH_TOKEN_DECIMALS,
      poolCreationFee: feeInfo.value,
    },
  };

  if (alc && typeof alc.planLaunchWithTokenConfig === 'function') {
    const built = await alc.planLaunchWithTokenConfig(launchPayload);
    const extracted = extractTxFields(
      built,
      params.deployment.launchFactoryAddress,
      feeInfo.value,
      feeInfo.source
    );
    if (extracted) {
      return {
        title: `Create ${cleanName} (${cleanSymbol})`,
        description: `Config #${parsedConfigId.toString()} · Fee ${formatEther(extracted.value)} ETH (${extracted.feeSource})`,
        ...extracted,
        expectedFeeBps: params.feeBps,
        sourceMode: 'sdk-plan',
      };
    }
  }

  for (const fnName of [
    'planCreateLaunchAt',
    'buildCreateAmmoraV4Launch',
    'buildCreateLaunch',
  ]) {
    if (typeof sdkAny[fnName] === 'function') {
      const built = await sdkAny[fnName]({
        ...launchPayload,
        factory: params.deployment.launchFactoryAddress,
      });
      const extracted = extractTxFields(
        built,
        params.deployment.launchFactoryAddress,
        feeInfo.value,
        feeInfo.source
      );
      if (extracted) {
        return {
          title: `Create ${cleanName} (${cleanSymbol})`,
          description: `SDK ${fnName} · Config #${parsedConfigId.toString()} · Fee ${formatEther(extracted.value)} ETH`,
          ...extracted,
          expectedFeeBps: params.feeBps,
          sourceMode: fnName.startsWith('plan') ? 'sdk-plan' : 'sdk-build',
        };
      }
    }
  }

  throw new Error('SDK launch planner did not return a valid transaction payload.');
}

export async function quoteAndPlanTrade(params: {
  trader: Address;
  curveAddress: Address;
  side: 'buy' | 'sell';
  amountDecimal: string;
  slippageBps: number;
  feeBps: number;
}): Promise<{ quotedOut: string; minOut: string; plan: TxPlan }> {
  const curveAddr = params.curveAddress.trim() as Address;
  const inDecimals =
    params.side === 'buy' ? QUOTE_WETH_DECIMALS : LAUNCH_TOKEN_DECIMALS;
  const outDecimals =
    params.side === 'buy' ? LAUNCH_TOKEN_DECIMALS : QUOTE_WETH_DECIMALS;
  const amountInRaw = parseUnits(params.amountDecimal || '0', inDecimals);

  let expectedOut = 0n;
  let planFields: { to: Address; data: Hex; value: bigint; feeSource: string } | null = null;
  let sourceMode: TxPlan['sourceMode'] = 'sdk-plan';

  if (typeof sdkAny.ALCClient === 'function') {
    try {
      const alc = new sdkAny.ALCClient({
        publicClient,
        chainId: GIWA_CHAIN_ID,
        curveAddress: curveAddr,
      });
      const quote = await alc.quoteExactInput?.({
        curveAddress: curveAddr,
        amountIn: amountInRaw,
        isBuy: params.side === 'buy',
      });
      expectedOut = toSafeBigInt(
        quote?.amountOut ?? quote?.outputAmount ?? quote,
        0n
      );

      const minOut =
        (expectedOut * BigInt(Math.max(0, 10000 - params.slippageBps))) / 10000n;
      const planned = await alc.planSwapExactInput?.({
        trader: params.trader,
        recipient: params.trader,
        curveAddress: curveAddr,
        amountIn: amountInRaw,
        minAmountOut: minOut,
        isBuy: params.side === 'buy',
      });
      planFields = extractTxFields(
        planned,
        curveAddr,
        params.side === 'buy' ? amountInRaw : 0n,
        'trade-amount'
      );
    } catch {
      // fallback below
    }
  }

  if (!planFields) {
    const fnList =
      params.side === 'buy'
        ? ['planNativeCurveSwap', 'buildNativeALCBuy', 'buildBuyExactIn']
        : ['planNativeCurveSwap', 'buildALCSellForNative', 'buildSellExactIn'];
    for (const fnName of fnList) {
      if (typeof sdkAny[fnName] === 'function') {
        const built = await sdkAny[fnName]({
          publicClient,
          chainId: GIWA_CHAIN_ID,
          trader: params.trader,
          recipient: params.trader,
          curveAddress: curveAddr,
          amountIn: amountInRaw,
          value: params.side === 'buy' ? amountInRaw : 0n,
        });
        planFields = extractTxFields(
          built,
          curveAddr,
          params.side === 'buy' ? amountInRaw : 0n,
          'trade-amount'
        );
        if (planFields) {
          sourceMode = fnName.startsWith('plan') ? 'sdk-plan' : 'sdk-build';
          break;
        }
      }
    }
  }

  if (!planFields) {
    throw new Error('SDK trade planner did not return a valid transaction payload.');
  }

  const minOut =
    (expectedOut * BigInt(Math.max(0, 10000 - params.slippageBps))) / 10000n;
  return {
    quotedOut: formatUnits(expectedOut, outDecimals),
    minOut: formatUnits(minOut, outDecimals),
    plan: {
      title: `${params.side.toUpperCase()} ${params.amountDecimal} on ALC Curve`,
      description: `Curve ${curveAddr} · Slippage ${(params.slippageBps / 100).toFixed(2)}%`,
      ...planFields,
      expectedFeeBps: params.feeBps,
      sourceMode,
    },
  };
}

export async function readGraduationView(
  curveAddress: Address
): Promise<MigrationViewData> {
  const curveAddr = curveAddress.trim() as Address;
  const raw: Record<string, unknown> = {};
  let progressText = 'Unable to read progress.';
  let preflightText = 'No preflight data.';

  if (typeof sdkAny.ALCClient === 'function') {
    const alc = new sdkAny.ALCClient({
      publicClient,
      chainId: GIWA_CHAIN_ID,
      curveAddress: curveAddr,
    });
    if (typeof alc.getMigrationProgress === 'function') {
      const progress = await alc.getMigrationProgress(curveAddr);
      raw.progress = progress;
      progressText = JSON.stringify(progress, (_, v) =>
        typeof v === 'bigint' ? v.toString() : v
      );
    }
    if (typeof alc.getMigrationPreflight === 'function') {
      const preflight = await alc.getMigrationPreflight(curveAddr);
      raw.preflight = preflight;
      preflightText = JSON.stringify(preflight, (_, v) =>
        typeof v === 'bigint' ? v.toString() : v
      );
    }
  }

  return { progressText, preflightText, raw };
}

export async function planGraduationTx(params: {
  caller: Address;
  curveAddress: Address;
  feeBps: number;
}): Promise<TxPlan> {
  const curveAddr = params.curveAddress.trim() as Address;
  const blockNumber = await publicClient.getBlockNumber();

  for (const fnName of [
    'planMigrateAtBlock',
    'buildGraduateALCSegmentedLaunchToV3',
    'buildGraduateALCSegmentedV3Launch',
  ]) {
    if (typeof sdkAny[fnName] === 'function') {
      const built = await sdkAny[fnName]({
        publicClient,
        chainId: GIWA_CHAIN_ID,
        curveAddress: curveAddr,
        caller: params.caller,
        blockNumber,
      });
      const extracted = extractTxFields(built, curveAddr, 0n, 'none');
      if (extracted) {
        return {
          title: 'Graduate ALC Curve to Pool',
          description: `SDK ${fnName} · Block #${blockNumber.toString()}`,
          ...extracted,
          expectedFeeBps: params.feeBps,
          sourceMode: fnName.startsWith('plan') ? 'sdk-plan' : 'sdk-build',
        };
      }
    }
  }

  throw new Error('SDK graduation planner did not return a valid transaction payload.');
}

export async function executeConfirmedTx(
  account: Address,
  plan: TxPlan,
  options?: { skipSimulation?: boolean }
): Promise<{ hash: Hash; status: 'success' | 'reverted' }> {
  if (plan.to === ZERO_ADDRESS) {
    throw new Error('Target contract address is zero.');
  }

  if (!options?.skipSimulation) {
    await publicClient.call({
      account,
      to: plan.to,
      data: plan.data,
      value: plan.value,
    });
  }

  const walletClient = getWalletClient();
  const hash = await walletClient.sendTransaction({
    account,
    chain: giwaSepolia,
    to: plan.to,
    data: plan.data,
    value: plan.value,
  });

  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  return { hash, status: receipt.status };
}

export function formatEthBalance(wei: bigint): string {
  return Number(formatEther(wei)).toFixed(5);
}
