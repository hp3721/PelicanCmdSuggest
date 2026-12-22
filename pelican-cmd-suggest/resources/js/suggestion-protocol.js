export function requestKey(value, cursor) {
    return `${value}\u0000${cursor}`;
}
