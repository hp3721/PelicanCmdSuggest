<script>
    (() => {
        // Filament 5.6.7 initializes its persisted sidebar group state as null,
        // but can evaluate groupIsCollapsed() before its sidebar template has
        // replaced that value with an array. Seed only the missing/null case.
        try {
            const value = localStorage.getItem('collapsedGroups');

            if (value === null || value === 'null') {
                localStorage.setItem('collapsedGroups', '[]');
            }
        } catch {
            // Storage can be unavailable in hardened/private browser contexts.
        }
    })();
</script>
