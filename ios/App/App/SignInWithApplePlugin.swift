import Foundation
import UIKit
import Capacitor
import AuthenticationServices

/// Capacitor 8 アプリ内蔵の Sign in with Apple ネイティブプラグイン。
/// 外部 SPM パッケージのバージョン制約に依存せず、iOS 標準の AuthenticationServices のみで認証を実行する。
@objc(SignInWithApplePlugin)
public class SignInWithApplePlugin: CAPPlugin, CAPBridgedPlugin, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    public let identifier = "SignInWithApplePlugin"
    public let jsName = "SignInWithApple"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "authorize", returnType: CAPPluginReturnPromise)
    ]

    private var activeCall: CAPPluginCall?

    /// Sign in with Apple のネイティブ認証シートを表示し、identityToken・authorizationCode・氏名情報を返す。
    @objc func authorize(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if self.activeCall != nil {
                call.reject("Sign in with Apple の認証がすでに進行中です。", "IN_PROGRESS")
                return
            }
            let rawScopes = call.getString("scopes")
            guard let requestedScopes = self.resolveRequestedScopes(from: rawScopes) else {
                call.reject("Sign in with Apple の scopes 指定が不正です。", "INVALID_SCOPES")
                return
            }

            self.activeCall = call

            let provider = ASAuthorizationAppleIDProvider()
            let request = provider.createRequest()
            request.requestedScopes = requestedScopes

            if let state = call.getString("state"), !state.isEmpty {
                request.state = state
            }
            if let nonce = call.getString("nonce"), !nonce.isEmpty {
                request.nonce = nonce
            }

            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = self
            controller.presentationContextProvider = self
            controller.performRequests()
        }
    }

    private func resolveRequestedScopes(from rawScopes: String?) -> [ASAuthorization.Scope]? {
        guard let rawScopes = rawScopes else {
            return [.fullName, .email]
        }
        let trimmed = rawScopes.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            return nil
        }
        var scopes: [ASAuthorization.Scope] = []
        for token in trimmed.split(whereSeparator: \.isWhitespace) {
            switch token.lowercased() {
            case "name", "fullname":
                if !scopes.contains(.fullName) {
                    scopes.append(.fullName)
                }
            case "email":
                if !scopes.contains(.email) {
                    scopes.append(.email)
                }
            default:
                return nil
            }
        }
        return scopes.isEmpty ? nil : scopes
    }

    public func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        if let window = self.bridge?.viewController?.view.window {
            return window
        }
        for scene in UIApplication.shared.connectedScenes {
            if let windowScene = scene as? UIWindowScene {
                if let keyWindow = windowScene.windows.first(where: { $0.isKeyWindow }) {
                    return keyWindow
                }
                if let firstWindow = windowScene.windows.first {
                    return firstWindow
                }
            }
        }
        return UIWindow()
    }

    public func authorizationController(
        controller: ASAuthorizationController,
        didCompleteWithAuthorization authorization: ASAuthorization
    ) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let call = self.activeCall else { return }
            self.activeCall = nil

            guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential else {
                call.reject("Sign in with Apple の認証資格情報を取得できませんでした。", "INVALID_CREDENTIAL")
                return
            }

            guard let identityTokenData = credential.identityToken,
                  let identityToken = String(data: identityTokenData, encoding: .utf8),
                  !identityToken.isEmpty,
                  let authorizationCodeData = credential.authorizationCode,
                  let authorizationCode = String(data: authorizationCodeData, encoding: .utf8),
                  !authorizationCode.isEmpty else {
                call.reject("Sign in with Apple から有効な認証トークンを取得できませんでした。", "MISSING_TOKEN")
                return
            }

            var responseData: [String: Any] = [
                "user": credential.user,
                "identityToken": identityToken,
                "authorizationCode": authorizationCode
            ]
            if let email = credential.email, !email.isEmpty {
                responseData["email"] = email
            }
            if let givenName = credential.fullName?.givenName, !givenName.isEmpty {
                responseData["givenName"] = givenName
            }
            if let familyName = credential.fullName?.familyName, !familyName.isEmpty {
                responseData["familyName"] = familyName
            }

            call.resolve(["response": responseData])
        }
    }

    public func authorizationController(
        controller: ASAuthorizationController,
        didCompleteWithError error: Error
    ) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let call = self.activeCall else { return }
            self.activeCall = nil

            if let authError = error as? ASAuthorizationError, authError.code == .canceled {
                call.reject("Sign in with Apple がキャンセルされました。", "USER_CANCELED", error)
                return
            }
            call.reject("Sign in with Apple の認証に失敗しました: \(error.localizedDescription)", "AUTHORIZATION_FAILED", error)
        }
    }
}
