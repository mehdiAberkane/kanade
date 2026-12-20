use super::*;

#[test]
fn a_language_lofty_cannot_write_is_unknown() {
    assert_eq!(writable(*b"fra"), *b"fra");
    assert_eq!(writable(*b"ENG"), *b"ENG");
    assert_eq!(writable(*b"XXX"), UNKNOWN_LANGUAGE);
    for language in [[0, 0, 0], *b"\0CO", *b"t. ", *b"12a", [0xdc, b's', b'a']] {
        assert_eq!(writable(language), UNKNOWN_LANGUAGE, "{language:?}");
    }
}

#[test]
fn a_field_is_touched_by_any_of_its_items() {
    let touched = [ItemKey::TrackTitle, ItemKey::DiscTotal];
    assert!(touches(&touched, &NUMBERS[1].items));
    assert!(!touches(&touched, &NUMBERS[0].items));
    assert!(touches(&touched, FRAMES[1].1));
    assert!(!touches(&touched, FRAMES[2].1));
    assert!(!touches(&touched, CONVERTED[0].items));
    assert!(touches(&[ItemKey::Year], CONVERTED[0].items));
    assert!(touches(&[ItemKey::RecordingDate], CONVERTED[0].items));
}
