//! 两个正式签名渠道通过同一 App Group 访问本地资料，不拼接另一应用的沙盒路径。
use objc2_core_foundation::{CFArray, CFRetained, CFString, CFType};
use objc2_foundation::{NSFileManager, NSString};
use std::{ffi::c_void, path::PathBuf, ptr::NonNull, sync::OnceLock};

static DIRECTORY: OnceLock<Result<Option<PathBuf>, String>> = OnceLock::new();

#[link(name = "Security", kind = "framework")]
extern "C" {
    fn SecTaskCreateFromSelf(allocator: *const c_void) -> *mut CFType;
    fn SecTaskCopyValueForEntitlement(
        task: *const CFType,
        entitlement: *const CFString,
        error: *mut *mut CFType,
    ) -> *mut CFType;
}

const INVALID: &str = "无法访问共享应用数据目录，请检查应用签名及 App Group 权限。";

fn entitlement(task: &CFType, key: &str) -> Option<CFRetained<CFType>> {
    let key = CFString::from_str(key);
    // Security 的 Copy 接口返回 +1 CF 对象，由 CFRetained 在离开作用域时释放。
    let value = unsafe { SecTaskCopyValueForEntitlement(task, &*key, std::ptr::null_mut()) };
    NonNull::new(value).map(|value| unsafe { CFRetained::from_raw(value) })
}

fn selected_group(
    team: Option<&str>,
    groups: &[String],
    bundle: &str,
) -> Result<Option<String>, String> {
    // 无共享签名权限的自建/调试包仍可离线使用独立目录，不冒用正式应用的共享容器。
    if groups.is_empty() {
        return Ok(None);
    }
    let team = team
        .filter(|team| {
            team.len() == 10
                && team
                    .bytes()
                    .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
        })
        .ok_or(INVALID)?;
    let expected = format!("{team}.{bundle}.library");
    if groups.iter().filter(|group| **group == expected).count() != 1 {
        return Err(INVALID.into());
    }
    Ok(Some(expected))
}

pub(crate) fn directory(bundle: &str) -> Result<Option<PathBuf>, String> {
    DIRECTORY.get_or_init(|| resolve(bundle)).clone()
}

fn resolve(bundle: &str) -> Result<Option<PathBuf>, String> {
    objc2::rc::autoreleasepool(|_| {
        // SecTask 属于 Core Foundation 对象，Create 接口的拥有权同样交由 CFRetained 管理。
        let task =
            NonNull::new(unsafe { SecTaskCreateFromSelf(std::ptr::null()) }).ok_or(INVALID)?;
        let task = unsafe { CFRetained::from_raw(task) };
        let team = entitlement(&task, "com.apple.developer.team-identifier");
        let team = team
            .as_ref()
            .and_then(|value| value.downcast_ref::<CFString>())
            .map(ToString::to_string);
        let values = entitlement(&task, "com.apple.security.application-groups");
        let mut groups = Vec::new();
        if let Some(values) = &values {
            let array = values.downcast_ref::<CFArray>().ok_or(INVALID)?;
            // Security 返回属性列表数组，成员均为 CF 对象；每个元素仍需验证为字符串。
            let array = unsafe { array.cast_unchecked::<CFType>() };
            for value in array.iter() {
                groups.push(value.downcast_ref::<CFString>().ok_or(INVALID)?.to_string());
            }
        }
        let Some(group) = selected_group(team.as_deref(), &groups, bundle)? else {
            return Ok(None);
        };
        let url = NSFileManager::defaultManager()
            .containerURLForSecurityApplicationGroupIdentifier(&NSString::from_str(&group))
            .ok_or(INVALID)?;
        let path = url
            .path()
            .map(|path| PathBuf::from(path.to_string()))
            .filter(|path| path.is_absolute())
            .ok_or(INVALID)?;
        Ok(Some(path))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_channels_select_the_same_team_scoped_group() {
        let group = "TESTTEAM00.org.example.motion.library".to_owned();
        assert_eq!(
            selected_group(
                Some("TESTTEAM00"),
                std::slice::from_ref(&group),
                "org.example.motion"
            )
            .unwrap(),
            Some(group)
        );
        assert!(selected_group(
            Some("OTHERTEAM0"),
            &["TESTTEAM00.org.example.motion.library".into()],
            "org.example.motion"
        )
        .is_err());
        assert!(selected_group(
            None,
            &["TESTTEAM00.org.example.motion.library".into()],
            "org.example.motion"
        )
        .is_err());
        assert_eq!(
            selected_group(None, &[], "org.example.motion").unwrap(),
            None
        );
    }
}
