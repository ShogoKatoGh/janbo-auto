import UIKit
import Capacitor

/// Capacitor 8 のブリッジ初期化時にアプリ内蔵プラグイン（SignInWithApplePlugin）を登録する ViewController。
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(SignInWithApplePlugin())
    }
}
