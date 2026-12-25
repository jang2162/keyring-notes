//! macOS 가 메뉴에 스스로 넣는 항목(받아쓰기·이모지·창 배치)의 언어. 고를 수 있는 언어는 Info.plist 의 CFBundleLocalizations 다.
//!
//! AppKit 은 시스템 언어를 따르고, 언어를 프로세스마다 처음 한 번만 고른다. 화면 언어를 시스템과 다르게 고른 사람에게는
//! 우리 메뉴와 언어가 갈리므로, 화면이 알려 준 언어를 적어 두었다가(save) 다음에 켤 때 앱을 만들기 전에 고르게 한다(apply).
//! 켜 둔 채 바꾼 언어는 다시 켠 뒤에 따른다.

use objc2::runtime::AnyObject;
use objc2_foundation::{
    ns_string, NSArgumentDomain, NSArray, NSBundle, NSDictionary, NSMutableCopying, NSString,
    NSUserDefaults,
};

const KEY: &str = "MenuLanguage";

/// 화면 언어를 적어 둔다. 시스템 언어를 따르면 None
pub fn save(language: Option<&str>) {
    let defaults = NSUserDefaults::standardUserDefaults();
    let key = NSString::from_str(KEY);
    if saved().as_deref() == language {
        return;
    }
    match language {
        // SAFETY: 문자열은 설정에 적을 수 있는 값이다
        Some(l) => unsafe { defaults.setObject_forKey(Some(&NSString::from_str(l)), &key) },
        None => defaults.removeObjectForKey(&key),
    }
}

fn saved() -> Option<String> {
    NSUserDefaults::standardUserDefaults()
        .stringForKey(&NSString::from_str(KEY))
        .map(|s| s.to_string())
}

pub fn apply() {
    if let Some(language) = saved() {
        choose(&language);
    }
}

/// 이 프로세스의 언어를 잠깐 덮고 AppKit 이 고르게 한 뒤 되돌린다. 덮은 채로 두면 웹뷰의 navigator.languages 도 그 언어가 되어,
/// 화면 언어를 「시스템」 으로 되돌려도 시스템 언어를 알 수 없다
fn choose(language: &str) {
    let defaults = NSUserDefaults::standardUserDefaults();
    // SAFETY: Foundation 의 상수다
    let domain = unsafe { NSArgumentDomain };
    let before = defaults.volatileDomainForName(domain);
    let during = before.mutableCopy();
    let languages = NSArray::from_retained_slice(&[NSString::from_str(language)]);
    during.insert(ns_string!("AppleLanguages"), &languages);
    set(&defaults, &during, domain);
    // 고른 언어는 번들마다 기억된다
    NSBundle::mainBundle().preferredLocalizations();
    if let Some(appkit) = NSBundle::bundleWithIdentifier(ns_string!("com.apple.AppKit")) {
        appkit.preferredLocalizations();
    }
    set(&defaults, &before, domain);
}

fn set(defaults: &NSUserDefaults, values: &NSDictionary<NSString, AnyObject>, domain: &NSString) {
    // SAFETY: 값은 이 도메인에서 읽은 것과 문자열 배열뿐이다
    unsafe { defaults.setVolatileDomain_forName(values, domain) }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 시험마다 프로세스가 하나라 고르는 일도 한 번뿐이다. 되돌리지 않으면 웹뷰가 시스템 언어를 잃는다
    #[test]
    fn appkit_만_고른_언어를_따르고_프로세스의_언어는_그대로다() {
        let languages = || {
            NSUserDefaults::standardUserDefaults()
                .arrayForKey(ns_string!("AppleLanguages"))
                .map(|a| format!("{a:?}"))
        };
        let before = languages();
        // 시스템 언어와 다른 쪽을 골라야 덮은 것이 드러난다
        let other = match before.as_deref() {
            Some(l) if l.contains("ko") => "en",
            _ => "ko",
        };
        choose(other);
        let appkit = NSBundle::bundleWithIdentifier(ns_string!("com.apple.AppKit")).unwrap();
        let picked = appkit.preferredLocalizations().firstObject().unwrap();
        assert_eq!(picked.to_string(), other);
        assert_eq!(languages(), before);
    }
}
