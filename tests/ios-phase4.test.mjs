import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppleAuthBridge } from '../src/ui/AppleAuthBridge.js';
import { JanboApp } from '../src/ui/JanboApp.js';
import { SingleFileHtmlBuilder } from '../scripts/build-index.mjs';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

class MemoryStorage {
  #map = new Map();
  getItem(key) {
    return this.#map.has(key) ? this.#map.get(key) : null;
  }
  setItem(key, value) {
    this.#map.set(key, String(value));
  }
  removeItem(key) {
    this.#map.delete(key);
  }
}

function createFakeDomRoot() {
  const listeners = new Map();
  return {
    innerHTML: '',
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type) {
      listeners.delete(type);
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
}

describe('Phase 4 検証: AppleAuthBridge・Universal Links・iOSネイティブ設定・バージョン2.0.0整合', () => {
  it('AppleAuthBridge: Capacitorネイティブ SignInWithApple プラグイン応答を正規化し欠落トークンや未提供環境を明示エラーで拒否する', async () => {
    const calls = [];
    const nativeCap = {
      isNativePlatform: () => true,
      Plugins: {
        SignInWithApple: {
          authorize: async (opts) => {
            calls.push(opts);
            return {
              response: {
                user: 'apple-sub-001',
                identityToken: 'id-token-native-123',
                authorizationCode: 'auth-code-native-456',
                familyName: '山田',
                givenName: '太郎',
              },
            };
          },
        },
      },
    };
    const bridge = new AppleAuthBridge({ capacitor: nativeCap, appleIdGlobal: null });
    assert.equal(bridge.isAvailable(), true);
    assert.equal(bridge.hasNativePlugin(), true);
    assert.equal(bridge.hasWebAppleId(), false);

    const provider = bridge.toProviderFunction();
    assert.equal(typeof provider, 'function');
    const creds = await provider();
    assert.deepEqual(creds, {
      idToken: 'id-token-native-123',
      authorizationCode: 'auth-code-native-456',
      displayName: '山田 太郎',
    });
    assert.deepEqual(calls, [{ scopes: 'email name' }]);

    // nativePromise フォールバックおよび 16 文字超過表示名の切り詰め
    const nativePromiseCap = {
      isNativePlatform: () => true,
      nativePromise: async (pluginName, methodName, payload) => {
        assert.equal(pluginName, 'SignInWithApple');
        assert.equal(methodName, 'authorize');
        assert.deepEqual(payload, { scopes: 'email name' });
        return {
          response: {
            identityToken: 'id-token-np',
            authorizationCode: 'auth-code-np',
            familyName: 'とても長い名字テスト',
            givenName: 'とても長い名前テスト',
          },
        };
      },
    };
    const npBridge = new AppleAuthBridge({ capacitor: nativePromiseCap, appleIdGlobal: null });
    const npCreds = await npBridge.authorize();
    assert.equal(npCreds.idToken, 'id-token-np');
    assert.equal(npCreds.authorizationCode, 'auth-code-np');
    assert.equal(npCreds.displayName.length, 16);

    // トークン欠落時は暗黙補完せず例外を送出する
    const brokenBridge = new AppleAuthBridge({
      capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          SignInWithApple: {
            authorize: async () => ({ response: { identityToken: '', authorizationCode: 'code' } }),
          },
        },
      },
      appleIdGlobal: null,
    });
    await assert.rejects(() => brokenBridge.authorize(), /有効な認証トークン/);

    // Web AppleID JS SDK 対応
    const webBridge = new AppleAuthBridge({
      capacitor: null,
      appleIdGlobal: {
        auth: {
          signIn: async () => ({
            authorization: {
              id_token: 'web-id-token',
              code: 'web-auth-code',
            },
            user: {
              name: { lastName: '佐藤', firstName: '花子' },
            },
          }),
        },
      },
    });
    assert.equal(webBridge.isAvailable(), true);
    assert.equal(webBridge.hasWebAppleId(), true);
    assert.deepEqual(await webBridge.authorize(), {
      idToken: 'web-id-token',
      authorizationCode: 'web-auth-code',
      displayName: '佐藤 花子',
    });

    // 未提供環境では toProviderFunction() が null を返し、authorize() は明示エラーを送出する
    const unavailable = new AppleAuthBridge({ capacitor: null, appleIdGlobal: null });
    assert.equal(unavailable.isAvailable(), false);
    assert.equal(unavailable.toProviderFunction(), null);
    await assert.rejects(() => unavailable.authorize(), /認証プロバイダ未設定/);
  });

  it('JanboApp Universal Links: コールドスタート getLaunchUrl と復帰時 appUrlOpen の招待URLを処理し、非招待URLを無視し、リスナ解除できる', async () => {
    let appUrlOpenCallback = null;
    let removed = false;
    const nativeCap = {
      isNativePlatform: () => true,
      Plugins: {
        App: {
          addListener: (eventName, cb) => {
            if (eventName === 'appUrlOpen') {
              appUrlOpenCallback = cb;
            }
            return {
              remove: () => {
                removed = true;
              },
            };
          },
          getLaunchUrl: async () => ({
            url: 'https://jantaku.app/invite/COLD-START-TOKEN',
          }),
        },
        SignInWithApple: {
          authorize: async () => ({
            response: {
              identityToken: 'tok-ios',
              authorizationCode: 'code-ios',
            },
          }),
        },
      },
    };

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    globalThis.window = {
      scrollY: 0,
      addEventListener() {},
      removeEventListener() {},
      scrollTo() {},
      setTimeout: () => 1,
      clearTimeout() {},
    };
    globalThis.document = {
      visibilityState: 'visible',
      body: {
        style: {},
        classList: { add() {}, remove() {} },
      },
      addEventListener() {},
      removeEventListener() {},
      querySelector() {
        return null;
      },
    };

    try {
      const storage = new MemoryStorage();
      const root = createFakeDomRoot();
      const modalRoot = createFakeDomRoot();
      const toastRoot = createFakeDomRoot();
      const app = new JanboApp({
        root,
        modalRoot,
        toastRoot,
        storage,
        cloudTokenStorage: new MemoryStorage(),
        cloudQueueStorage: new MemoryStorage(),
        capacitor: nativeCap,
        location: { protocol: 'capacitor:', origin: 'capacitor://localhost', pathname: '/', search: '' },
        navigator: { onLine: true },
        fetch: async () => ({
          ok: true,
          status: 200,
          json: async () => ({}),
        }),
      });

      app.mount();
      const launchRes = await app.nativeLaunchUrlResult();
      assert.deepEqual(launchRes, { handled: true, token: 'COLD-START-TOKEN' });
      assert.equal(typeof appUrlOpenCallback, 'function');
      assert.match(modalRoot.innerHTML, /ログイン/);

      // 招待以外のURLは無視する
      const ignored = await app.handleIncomingAppUrl('https://jantaku.app/s/PUBLIC-SHARE-TOKEN');
      assert.deepEqual(ignored, { handled: false, token: null });

      // 復帰時 appUrlOpen イベント結線だけでクエリ形式の招待URLを処理できること（手動再実行しない）
      appUrlOpenCallback({ url: 'https://jantaku.app/?invite=RESUME-TOKEN-99' });
      const openEventRes = await app.lastNativeAppUrlResult();
      assert.deepEqual(openEventRes, { handled: true, token: 'RESUME-TOKEN-99' });
      assert.match(modalRoot.innerHTML, /ログイン/);

      // ネイティブ Capacitor 環境では既定の AppleAuthBridge 経由で資格情報取得できる
      const obtained = await app.cloudClient().obtainAppleCredentials();
      assert.equal(obtained.idToken, 'tok-ios');
      assert.equal(obtained.authorizationCode, 'code-ios');

      // リスナ解除
      await app.unbindNativeAppUrlListener();
      assert.equal(removed, true);

      // ログイン済み状態での appUrlOpen 受信で招待プレビュー API が自動実行されモーダル遷移すること
      let loggedInAppUrlOpenCb = null;
      const requestedUrls = [];
      const loggedInModalRoot = createFakeDomRoot();
      const loggedInApp = new JanboApp({
        root: createFakeDomRoot(),
        modalRoot: loggedInModalRoot,
        toastRoot: createFakeDomRoot(),
        storage: new MemoryStorage(),
        cloudTokenStorage: new MemoryStorage(),
        cloudQueueStorage: new MemoryStorage(),
        capacitor: {
          isNativePlatform: () => true,
          Plugins: {
            App: {
              addListener: (eventName, cb) => {
                if (eventName === 'appUrlOpen') loggedInAppUrlOpenCb = cb;
                return { remove: () => {} };
              },
              getLaunchUrl: async () => ({ url: '' }),
            },
            SignInWithApple: {
              authorize: async () => ({
                response: { identityToken: 'tok-login', authorizationCode: 'code-login' },
              }),
            },
          },
        },
        location: { protocol: 'capacitor:', origin: 'capacitor://localhost', pathname: '/', search: '' },
        navigator: { onLine: true },
        fetch: async (url) => {
          requestedUrls.push(String(url));
          if (String(url).endsWith('/api/v1/auth/apple')) {
            return new Response(
              JSON.stringify({
                accessToken: 'acc-ios-1',
                accessTokenExpiresAt: '2026-12-31T23:59:59.000Z',
                refreshToken: 'ref-ios-1',
                refreshTokenExpiresAt: '2027-01-30T23:59:59.000Z',
                user: {
                  userId: 'u-ios-1',
                  friendCode: 'IOS12345',
                  displayName: 'iOS太郎',
                  userStatus: 'ACTIVE',
                  registeredDatetime: '2026-06-01T00:00:00.000Z',
                  lockVersion: 1,
                },
                authProviders: [
                  {
                    authProviderType: 'APPLE',
                    providerSubject: 'sub-ios-1',
                    emailAddress: 'ios@privaterelay.appleid.com',
                    linkedDatetime: '2026-06-01T00:00:00.000Z',
                  },
                ],
                pendingApprovalCount: 0,
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          if (String(url).endsWith('/api/v1/invites/LOGGED-IN-INVITE/claim')) {
            return new Response(
              JSON.stringify({
                invite: {
                  gameSessionId: 'gs-100',
                  gameDate: '2026-12-31',
                  slotNo: 2,
                  guestDisplayName: 'ゲストB',
                  issuedUser: {
                    displayName: 'ホストA',
                    friendCode: 'HOST1234',
                  },
                  expiresDatetime: '2027-01-01T23:59:59.000Z',
                  alreadyParticipating: false,
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
        },
      });
      loggedInApp.mount();
      await loggedInApp.nativeLaunchUrlResult();
      const loginCreds = await loggedInApp.cloudClient().obtainAppleCredentials();
      await loggedInApp.cloudClient().authenticateWithApple(loginCreds);
      assert.equal(loggedInApp.cloudClient().isAuthenticated(), true);

      loggedInAppUrlOpenCb({ url: 'https://jantaku.app/invite/LOGGED-IN-INVITE' });
      const loggedInOpenRes = await loggedInApp.lastNativeAppUrlResult();
      assert.deepEqual(loggedInOpenRes, { handled: true, token: 'LOGGED-IN-INVITE' });
      assert.ok(
        requestedUrls.some((u) => u.endsWith('/api/v1/invites/LOGGED-IN-INVITE/claim')),
        'ログイン済み時の appUrlOpen で招待プレビュー API が呼ばれること'
      );
      assert.match(loggedInModalRoot.innerHTML, /ゲストB/);

      // getLaunchUrl() 失敗時は握り潰さずエラーバナー・トーストへ通知し { handled: false, token: null, error } を返すこと
      const errorRoot = createFakeDomRoot();
      const errorToastRoot = createFakeDomRoot();
      const failingApp = new JanboApp({
        root: errorRoot,
        modalRoot: createFakeDomRoot(),
        toastRoot: errorToastRoot,
        storage: new MemoryStorage(),
        cloudTokenStorage: new MemoryStorage(),
        cloudQueueStorage: new MemoryStorage(),
        capacitor: {
          isNativePlatform: () => true,
          Plugins: {
            App: {
              addListener: () => ({ remove: () => {} }),
              getLaunchUrl: async () => {
                throw new Error('native bridge failure');
              },
            },
          },
        },
        location: { protocol: 'capacitor:', origin: 'capacitor://localhost', pathname: '/', search: '' },
        navigator: { onLine: true },
        fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
      });
      failingApp.mount();
      const failedLaunchRes = await failingApp.nativeLaunchUrlResult();
      assert.equal(failedLaunchRes.handled, false);
      assert.equal(failedLaunchRes.token, null);
      assert.ok(failedLaunchRes.error instanceof Error);
      assert.match(failedLaunchRes.error.message, /native bridge failure/);
      assert.match(errorRoot.innerHTML, /起動URLの取得に失敗しました/);
      assert.match(errorToastRoot.innerHTML, /起動URLの取得に失敗しました/);
    } finally {
      if (prevWindow === undefined) {
        delete globalThis.window;
      } else {
        globalThis.window = prevWindow;
      }
      if (prevDocument === undefined) {
        delete globalThis.document;
      } else {
        globalThis.document = prevDocument;
      }
    }
  });

  it('iOSネイティブ資産・Entitlements・project.pbxproj・CapApp-SPM・build-index・バージョン2.0.0と00400案内文が整合する', () => {
    const pkg = JSON.parse(readFileSync(resolve(rootDir, 'package.json'), 'utf8'));
    const workerPkg = JSON.parse(readFileSync(resolve(rootDir, 'worker/package.json'), 'utf8'));
    assert.equal(pkg.version, '2.0.0');
    assert.equal(workerPkg.version, '2.0.0');
    assert.ok(pkg.dependencies['@capacitor/app'], '@capacitor/app が依存に含まれていること');

    // Swift プラグイン・MainViewController・SceneDelegate・Storyboard・Entitlements の存在と必須宣言
    const pluginSwiftPath = resolve(rootDir, 'ios/App/App/SignInWithApplePlugin.swift');
    const mainVcPath = resolve(rootDir, 'ios/App/App/MainViewController.swift');
    const entitlementsPath = resolve(rootDir, 'ios/App/App/App.entitlements');
    assert.equal(existsSync(pluginSwiftPath), true);
    assert.equal(existsSync(mainVcPath), true);
    assert.equal(existsSync(entitlementsPath), true);

    const pluginSwift = readFileSync(pluginSwiftPath, 'utf8');
    assert.match(pluginSwift, /import AuthenticationServices/);
    assert.match(pluginSwift, /public let jsName = "SignInWithApple"/);
    assert.match(pluginSwift, /ASAuthorizationAppleIDProvider/);
    assert.match(pluginSwift, /INVALID_SCOPES/);
    assert.equal((pluginSwift.match(/DispatchQueue\.main\.async/g) ?? []).length, 3);
    assert.match(pluginSwift, /call\.reject/);

    const mainVc = readFileSync(mainVcPath, 'utf8');
    assert.match(mainVc, /class MainViewController:\s*CAPBridgeViewController/);
    assert.match(mainVc, /bridge\?\.registerPluginInstance\(SignInWithApplePlugin\(\)\)/);

    const sceneDelegate = readFileSync(resolve(rootDir, 'ios/App/App/SceneDelegate.swift'), 'utf8');
    assert.match(sceneDelegate, /MainViewController\(\)/);
    assert.match(sceneDelegate, /SceneDelegateProxy\.shared\.scene\(scene,\s*continue:\s*userActivity\)/);

    const storyboard = readFileSync(resolve(rootDir, 'ios/App/App/Base.lproj/Main.storyboard'), 'utf8');
    assert.match(storyboard, /customClass="MainViewController"/);

    const entitlements = readFileSync(entitlementsPath, 'utf8');
    assert.match(entitlements, /com\.apple\.developer\.applesignin/);
    assert.match(entitlements, /com\.apple\.developer\.associated-domains/);
    assert.match(entitlements, /applinks:jantaku\.app/);

    const pbxproj = readFileSync(resolve(rootDir, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
    assert.match(pbxproj, /SignInWithApplePlugin\.swift in Sources/);
    assert.match(pbxproj, /MainViewController\.swift in Sources/);
    assert.match(pbxproj, /CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/);
    const marketingVersions = pbxproj.match(/MARKETING_VERSION = 2\.0\.0;/g) ?? [];
    assert.equal(marketingVersions.length, 2, 'Debug / Release 双方の MARKETING_VERSION が 2.0.0 であること');

    const spmPackage = readFileSync(resolve(rootDir, 'ios/App/CapApp-SPM/Package.swift'), 'utf8');
    assert.match(spmPackage, /CapacitorApp/);
    assert.match(spmPackage, /capacitor-swift-pm\.git",\s*exact:\s*"8\./);

    // build-index.mjs に AppleAuthBridge とクラウド API ベース URL 解決が含まれ、各環境で期待通りに解決されること
    const builder = new SingleFileHtmlBuilder(rootDir);
    const bundled = builder.buildBundleScript();
    assert.match(bundled, /class AppleAuthBridge/);
    assert.match(bundled, /const DEFAULT_CLOUD_API_BASE_URL = "https:\/\/jantaku\.app";/);
    const resolverMatch = bundled.match(
      /const DEFAULT_CLOUD_API_BASE_URL = "https:\/\/jantaku\.app";\s*function resolveDefaultCloudApiBaseUrl\(isNative, loc\) \{[\s\S]*?\n\}/
    );
    assert.ok(resolverMatch, 'resolveDefaultCloudApiBaseUrl が結合スクリプトへ含まれること');
    const resolveDefaultCloudApiBaseUrl = new Function(`${resolverMatch[0]}\nreturn resolveDefaultCloudApiBaseUrl;`)();
    assert.equal(
      resolveDefaultCloudApiBaseUrl(true, { protocol: 'capacitor:', hostname: 'localhost' }),
      'https://jantaku.app'
    );
    assert.equal(
      resolveDefaultCloudApiBaseUrl(false, { protocol: 'ionic:', hostname: 'localhost' }),
      'https://jantaku.app'
    );
    assert.equal(
      resolveDefaultCloudApiBaseUrl(false, { protocol: 'https:', hostname: 'shogokatogh.github.io' }),
      'https://jantaku.app'
    );
    assert.equal(
      resolveDefaultCloudApiBaseUrl(false, { protocol: 'https:', hostname: 'jantaku.app' }),
      'https://jantaku.app'
    );
    assert.equal(
      resolveDefaultCloudApiBaseUrl(false, { protocol: 'http:', hostname: 'localhost' }),
      ''
    );
    assert.equal(
      resolveDefaultCloudApiBaseUrl(false, { protocol: 'https:', hostname: 'localhost' }),
      ''
    );
    assert.equal(
      resolveDefaultCloudApiBaseUrl(false, { protocol: 'https:', hostname: '127.0.0.1' }),
      ''
    );
    assert.equal(
      resolveDefaultCloudApiBaseUrl(false, { protocol: 'file:', hostname: '' }),
      ''
    );

    // worker/wrangler.toml の CORS 許可オリジンに GitHub Pages が厳格オリジン形式で含まれること
    const wranglerToml = readFileSync(resolve(rootDir, 'worker/wrangler.toml'), 'utf8');
    const corsMatch = wranglerToml.match(/^ALLOWED_CORS_ORIGINS\s*=\s*"([^"]*)"$/m);
    assert.ok(corsMatch, 'worker/wrangler.toml に ALLOWED_CORS_ORIGINS が定義されていること');
    const corsOrigins = corsMatch[1].split(',').map((s) => s.trim());
    assert.ok(corsOrigins.every((origin) => origin.length > 0), 'ALLOWED_CORS_ORIGINS に空要素がないこと');
    for (const origin of corsOrigins) {
      const parsed = new URL(origin);
      const isHttp = parsed.protocol === 'https:' || parsed.protocol === 'http:';
      const isApp = parsed.protocol === 'capacitor:' || parsed.protocol === 'ionic:';
      assert.ok(isHttp || isApp, `許可外のスキームが含まれないこと: ${origin}`);
      assert.equal(parsed.search, '', `クエリを含まないこと: ${origin}`);
      assert.equal(parsed.hash, '', `フラグメントを含まないこと: ${origin}`);
      if (isHttp) {
        assert.equal(parsed.pathname, '/', `HTTP(S) オリジンにパスを含まないこと: ${origin}`);
      }
    }
    assert.ok(corsOrigins.includes('https://jantaku.app'));
    assert.ok(corsOrigins.includes('https://shogokatogh.github.io'));

    // 00400 案内文（JanboApp.js）と privacy.html が整合する主要項目を含むこと
    const appSource = readFileSync(resolve(rootDir, 'src/ui/JanboApp.js'), 'utf8');
    assert.match(appSource, /Cloudflare・Resend・Apple/);
    assert.match(appSource, /Apple 非公開リレーメール/);
    assert.match(appSource, /退会済み枠/);
  });
});
