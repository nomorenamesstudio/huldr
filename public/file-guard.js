// A classic script still runs from file://, where the module bundle can't load.
if (location.protocol === 'file:') document.documentElement.classList.add('from-file');
