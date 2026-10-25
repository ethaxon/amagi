//! Variable-length Base-62 sort keys ordered by their ASCII representation.

const DIGITS: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/// Returns a key strictly between the supplied bounds. An absent bound is open.
/// Returns `None` for invalid bounds or an adjacent legacy pair (such as `A`, `A0`).
pub fn key_between(left: Option<&str>, right: Option<&str>) -> Option<String> {
    if !valid_bounds(left, right) {
        return None;
    }

    let left = left.unwrap_or_default().as_bytes();
    let right = right.map(str::as_bytes);
    let mut key = String::new();
    let mut ceiling = right;
    for depth in 0.. {
        let lower = left.get(depth).map_or(-1, |byte| digit(*byte));
        let upper = match ceiling {
            Some(bound) => digit(*bound.get(depth)?),
            None => 62,
        };
        if upper - lower > 1 {
            let midpoint = (lower + upper) / 2;
            key.push(DIGITS[midpoint as usize] as char);
            if midpoint == 0 {
                key.push('V');
            }
            return Some(key);
        }
        if lower < 0 {
            key.push('0');
            if ceiling.is_some_and(|bound| bound.len() == depth + 1) {
                key.pop();
                return None;
            }
            if ceiling.is_some_and(|bound| bound[depth + 1..].iter().all(|byte| *byte == b'0')) {
                return Some(key);
            }
        } else {
            key.push(DIGITS[lower as usize] as char);
            if lower < upper {
                ceiling = None;
            }
        }
    }
    unreachable!()
}

fn valid_bounds(left: Option<&str>, right: Option<&str>) -> bool {
    [left, right]
        .into_iter()
        .flatten()
        .all(|key| !key.is_empty() && key.bytes().all(|byte| byte.is_ascii_alphanumeric()))
        && left.zip(right).is_none_or(|(left, right)| left < right)
}

fn digit(byte: u8) -> i32 {
    match byte {
        b'0'..=b'9' => i32::from(byte - b'0'),
        b'A'..=b'Z' => i32::from(byte - b'A') + 10,
        _ => i32::from(byte - b'a') + 36,
    }
}

/// Generates sorted keys by recursively subdividing the interval to limit key growth.
pub fn generate_keys_between(
    left: Option<&str>,
    right: Option<&str>,
    count: usize,
) -> Option<Vec<String>> {
    fn generate(
        keys: &mut Vec<String>,
        left: Option<&str>,
        right: Option<&str>,
        count: usize,
    ) -> Option<()> {
        if count > 0 {
            let middle = key_between(left, right)?;
            let split = count / 2;
            generate(keys, left, Some(&middle), split)?;
            keys.push(middle.clone());
            generate(keys, Some(&middle), right, count - split - 1)?;
        }
        Some(())
    }

    if count == 0 {
        return Some(Vec::new());
    }
    if !valid_bounds(left, right) {
        return None;
    }
    // The only finite intervals consist solely of successive zero prefixes.
    if let Some(right) = right
        && let Some(zeros) = right.strip_prefix(left.unwrap_or_default())
        && !zeros.is_empty()
        && zeros.bytes().all(|byte| byte == b'0')
        && count < zeros.len()
    {
        let prefix = left.unwrap_or_default();
        return Some(
            (1..=count)
                .map(|length| format!("{prefix}{}", &zeros[..length]))
                .collect(),
        );
    }
    let mut keys = Vec::with_capacity(count);
    generate(&mut keys, left, right, count)?;
    Some(keys)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn open_bounds_and_digit_boundaries() {
        for (left, right) in [
            (None, None),
            (None, Some("1")),
            (Some("z"), None),
            (Some("A"), Some("A1")),
            (Some("A"), Some("A00")),
            (Some("9"), Some("A")),
        ] {
            let key = key_between(left, right).unwrap();
            assert!(left.is_none_or(|left| left < key.as_str()));
            assert!(right.is_none_or(|right| key.as_str() < right));
        }
    }

    #[test]
    fn dense_insertions_are_strictly_ordered() {
        let mut first = "1".to_owned();
        let mut last = "z".to_owned();
        for _ in 0..1024 {
            let next_first = key_between(None, Some(&first)).unwrap();
            let next_last = key_between(Some(&last), None).unwrap();
            assert!(next_first < first && next_last > last);
            first = next_first;
            last = next_last;
        }
        let keys = generate_keys_between(Some("1"), Some("2"), 4096).unwrap();
        assert!(keys.windows(2).all(|pair| pair[0] < pair[1]));
        assert!(
            keys.iter()
                .all(|key| key.as_str() > "1" && key.as_str() < "2" && key.len() < 8)
        );
    }

    #[test]
    fn rejects_invalid_and_adjacent_bounds() {
        for (left, right) in [
            (None, Some("0")),
            (Some("A"), Some("A0")),
            (Some("B"), Some("A")),
            (Some("A"), Some("A")),
            (Some("-"), None),
            (Some(""), None),
        ] {
            assert_eq!(key_between(left, right), None);
        }
        assert_eq!(generate_keys_between(None, None, 0), Some(vec![]));
        assert_eq!(
            generate_keys_between(Some("A"), Some("A000"), 2),
            Some(vec!["A0".to_owned(), "A00".to_owned()])
        );
        assert_eq!(generate_keys_between(None, Some("00"), 2), None);
    }
}
