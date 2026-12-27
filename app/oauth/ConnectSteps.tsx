/** How to add an address in Claude and ChatGPT. No colors, so it fits light and dark pages. */
export function ConnectSteps() {
  const steps = [
    [
      'In Claude',
      [
        'Open the Connectors page and choose "Add custom connector".',
        'Paste the address, add it and choose Connect.',
        'Sign in to your league here and choose Allow.',
      ],
    ],
    [
      'In ChatGPT',
      [
        'On the ChatGPT website, turn on Developer mode in the settings.',
        'In the apps settings, create an app and paste the address. Choose OAuth.',
        'Sign in to your league here and choose Allow.',
      ],
    ],
  ] as const;
  return (
    <>
      {steps.map(([title, list]) => (
        <div key={title} className="text-sm">
          <h3 className="font-medium">{title}</h3>
          <ol className="list-decimal pl-5 mt-1">
            {list.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
      ))}
      <p className="text-sm">
        Menu names in Claude and ChatGPT change now and then, and some plans don&apos;t include this.
      </p>
    </>
  );
}
